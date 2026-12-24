"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VARS_SCHEMA_VERSION = void 0;
exports.snapshotVars = snapshotVars;
exports.restoreVars = restoreVars;
exports.rehydrateLocalFunctions = rehydrateLocalFunctions;
const forgescript_1 = require("@tryforge/forgescript");
const Logger_1 = require("./@internal/Logger");
/** Version 0 used plain JSON. Version 1 tags dates, maps, sets, regular expressions and big integers and skips individual unsupported values. */
exports.VARS_SCHEMA_VERSION = 1;
const TAG = "$forge";
function isTagged(value) {
    return TAG in value;
}
function isPlainObject(value) {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
const FAILED = { ok: false };
/** Used by codecs with no nested values to encode. */
const NO_WALK = () => FAILED;
/** Encoders and decoders indexed by type tag. */
const CODECS = {
    bigint: {
        supports: (value) => typeof value === "bigint",
        serialize: (value) => ({ ok: true, value: value.toString() }),
        deserialize: (payload) => BigInt(payload),
    },
    date: {
        supports: (value) => value instanceof Date,
        serialize: (value) => Number.isFinite(value.getTime()) ? { ok: true, value: value.toISOString() } : FAILED,
        deserialize: (payload) => new Date(payload),
    },
    regexp: {
        supports: (value) => value instanceof RegExp,
        serialize: (value) => ({ ok: true, value: { source: value.source, flags: value.flags } }),
        deserialize: (payload) => {
            const { source, flags } = payload;
            return new RegExp(source, flags);
        },
    },
    map: {
        supports: (value) => value instanceof Map,
        serialize: (value, walk) => {
            const entries = [];
            for (const [key, item] of value) {
                const encodedKey = walk(key, "<key>");
                const encodedItem = walk(item, "<value>");
                if (encodedKey.ok && encodedItem.ok)
                    entries.push([encodedKey.value, encodedItem.value]);
            }
            return { ok: true, value: entries };
        },
        deserialize: (payload) => new Map(payload.map(([key, item]) => [decode(key), decode(item)])),
    },
    set: {
        supports: (value) => value instanceof Set,
        serialize: (value, walk) => {
            const items = [];
            for (const item of value) {
                const encoded = walk(item, "<item>");
                if (encoded.ok)
                    items.push(encoded.value);
            }
            return { ok: true, value: items };
        },
        deserialize: (payload) => new Set(payload.map(decode)),
    },
};
/**
 * Encodes a value and wraps it in its tagged representation.
 * @param tag Codec to run.
 * @param value Value to encode.
 * @param walk Encoder for nested values.
 */
function applyCodec(tag, value, walk) {
    const payload = CODECS[tag].serialize(value, walk);
    return payload.ok ? { ok: true, value: { [TAG]: tag, value: payload.value } } : FAILED;
}
/**
 * Converts a value to JSON-compatible data while preserving its type.
 * @param value Value to encode.
 * @param seen Objects on the current path, to break cycles.
 * @param path Variable path used in log messages.
 * @param dropped Tracks unsupported values.
 */
function encode(value, seen, path, dropped) {
    if (value === null)
        return { ok: true, value: null };
    switch (typeof value) {
        case "string":
        case "boolean":
            return { ok: true, value };
        case "number":
            if (Number.isFinite(value))
                return { ok: true, value };
            dropped.push(`${path} (${String(value)})`);
            return FAILED;
        case "bigint":
            return applyCodec("bigint", value, NO_WALK);
        case "object":
            break;
        default:
            dropped.push(`${path} (${typeof value})`);
            return FAILED;
    }
    const obj = value;
    if (seen.has(obj)) {
        dropped.push(`${path} (circular)`);
        return FAILED;
    }
    seen.add(obj);
    try {
        const tag = Object.keys(CODECS).find((name) => CODECS[name].supports(obj));
        if (tag)
            return applyCodec(tag, obj, (item, suffix) => encode(item, seen, `${path}${suffix}`, dropped));
        if (Array.isArray(obj)) {
            // Use null to preserve subsequent array indices
            return {
                ok: true,
                value: obj.map((item, index) => {
                    const encoded = encode(item, seen, `${path}[${index}]`, dropped);
                    return encoded.ok ? encoded.value : null;
                }),
            };
        }
        if (!isPlainObject(obj)) {
            dropped.push(`${path} (${obj.constructor?.name ?? "object"})`);
            return FAILED;
        }
        const out = {};
        for (const [key, item] of Object.entries(obj)) {
            const encoded = encode(item, seen, `${path}.${key}`, dropped);
            if (encoded.ok)
                out[key] = encoded.value;
        }
        // Escape objects whose keys could be mistaken for type tags
        return { ok: true, value: isTagged(obj) ? { [TAG]: "raw", value: out } : out };
    }
    finally {
        seen.delete(obj);
    }
}
/**
 * Rebuilds a value written by {@link encode}.
 * @param value Stored value.
 */
function decode(value) {
    if (value === null || typeof value !== "object")
        return value;
    if (Array.isArray(value))
        return value.map(decode);
    const obj = value;
    if (!isTagged(obj))
        return decodeEntries(obj);
    const inner = obj.value;
    // The payload's tag key is user data
    if (obj[TAG] === "raw")
        return decodeEntries(inner);
    // An unknown tag may belong to a newer schema
    return CODECS[obj[TAG]]?.deserialize(inner);
}
const decodeEntries = (obj) => Object.fromEntries(Object.entries(obj).map(([key, item]) => [key, decode(item)]));
function encodeRecord(source) {
    const kept = {};
    const dropped = [];
    for (const [key, value] of Object.entries(source)) {
        const before = dropped.length;
        const encoded = encode(value, new WeakSet(), key, dropped);
        if (encoded.ok)
            kept[key] = encoded.value;
        else if (dropped.length === before)
            dropped.push(key);
    }
    return { kept, dropped };
}
/**
 * Serializes timer variables for restoration after a restart.
 * Preserves JSON values, dates, maps, sets, regular expressions and big integers.
 * Logs and skips unsupported values, including functions, custom class instances and Discord objects.
 * @param runtime Variables to serialize.
 * @param label Prefix for log messages, such as the name of the scheduling function.
 */
function snapshotVars(runtime, label) {
    const keywords = encodeRecord(runtime.keywords ?? {});
    const environment = encodeRecord(runtime.environment ?? {});
    const localFunctions = Object.fromEntries(Object.entries(runtime.localFunctions ?? {}).map(([fnName, data]) => [
        fnName,
        { code: data.code.rawValue, args: data.args },
    ]));
    const dropped = [...keywords.dropped, ...environment.dropped];
    if (dropped.length) {
        Logger_1.Logger.warn(`${label} | Not persisting non-serializable variables: ${dropped.join(", ")}`);
    }
    return {
        keywords: keywords.kept,
        environment: environment.kept,
        localFunctions,
    };
}
/**
 * Reads back a record written by {@link snapshotVars}.
 * @param source Stored record.
 * @param version Schema it was written under.
 */
function restoreVars(source, version) {
    if (!source)
        return {};
    // Version 0 stores plain JSON without type tags
    if (version < 1)
        return { ...source };
    const out = {};
    for (const [key, value] of Object.entries(source)) {
        const decoded = decode(value);
        if (decoded !== undefined)
            out[key] = decoded;
    }
    return out;
}
/**
 * Restores `localFunctions` by recompiling the stored code and skipping functions that fail to compile.
 * @param stored Local functions as stored.
 * @param path Command path to compile against.
 * @param label Timer identifier for log messages.
 */
function rehydrateLocalFunctions(stored, path, label) {
    const out = {};
    if (!stored)
        return out;
    for (const [fnName, data] of Object.entries(stored)) {
        try {
            const compiled = forgescript_1.Compiler.compile(data.code, path);
            out[fnName] = {
                args: data.args.slice(),
                code: {
                    value: compiled.code,
                    rawValue: data.code,
                    functions: compiled.functions,
                    resolve: compiled.resolve,
                },
            };
        }
        catch (err) {
            Logger_1.Logger.warn(`${label} | Dropping local function "${fnName}": failed to recompile`);
            Logger_1.Logger.untagged(err);
        }
    }
    return out;
}
//# sourceMappingURL=PersistedVars.js.map