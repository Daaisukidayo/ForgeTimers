import { Compiler, IExtendedCompiledFunctionField, ILocalFunctionData } from "@tryforge/forgescript"
import { Logger } from "./@internal/Logger"

export interface IPersistedLocalFunction {
    code: string
    args: string[]
}

/** Interaction that scheduled the timer. Discord accepts replies with its token for 15 minutes. */
export interface IPersistedInteraction {
    id: string
    token: string
}

export interface IPersistedVars {
    keywords?: Record<string, unknown>
    environment?: Record<string, unknown>
    localFunctions?: Record<string, IPersistedLocalFunction>
    interaction?: IPersistedInteraction
}

/** Version 0 used plain JSON. Version 1 tags dates, maps, sets, regular expressions and big integers and skips individual unsupported values. */
export const VARS_SCHEMA_VERSION = 1

const TAG = "$forge"

interface ITagged {
    [TAG]: string
    value: unknown
}

function isTagged(value: object): value is ITagged {
    return TAG in value
}

function isPlainObject(value: object) {
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

type Encoded = { ok: true; value: unknown } | { ok: false }

const FAILED: Encoded = { ok: false }

/** Encodes a nested value and tracks its path for logging. */
type Walk = (value: unknown, suffix: string) => Encoded

/** Used by codecs with no nested values to encode. */
const NO_WALK: Walk = () => FAILED

interface ICodec {
    /**
     * Checks whether the codec supports this value.
     * @param value Value to test.
     */
    supports(value: unknown): boolean
    /**
     * Returns the payload or FAILED if encoding fails.
     * @param value Value to encode.
     * @param walk Encoder for nested values.
     */
    serialize(value: never, walk: Walk): Encoded
    /**
     * Decodes the stored payload.
     * @param payload Data associated with the type tag.
     */
    deserialize(payload: unknown): unknown
}

/** Encoders and decoders indexed by type tag. */
const CODECS: Record<string, ICodec> = {
    bigint: {
        supports: (value) => typeof value === "bigint",
        serialize: (value: bigint) => ({ ok: true, value: value.toString() }),
        deserialize: (payload) => BigInt(payload as string),
    },
    date: {
        supports: (value) => value instanceof Date,
        serialize: (value: Date) =>
            Number.isFinite(value.getTime()) ? { ok: true, value: value.toISOString() } : FAILED,
        deserialize: (payload) => new Date(payload as string),
    },
    regexp: {
        supports: (value) => value instanceof RegExp,
        serialize: (value: RegExp) => ({ ok: true, value: { source: value.source, flags: value.flags } }),
        deserialize: (payload) => {
            const { source, flags } = payload as { source: string; flags: string }
            return new RegExp(source, flags)
        },
    },
    map: {
        supports: (value) => value instanceof Map,
        serialize: (value: Map<unknown, unknown>, walk) => {
            const entries: unknown[] = []

            for (const [key, item] of value) {
                const encodedKey = walk(key, "<key>")
                const encodedItem = walk(item, "<value>")
                if (encodedKey.ok && encodedItem.ok) entries.push([encodedKey.value, encodedItem.value])
            }

            return { ok: true, value: entries }
        },
        deserialize: (payload) =>
            new Map((payload as [unknown, unknown][]).map(([key, item]) => [decode(key), decode(item)])),
    },
    set: {
        supports: (value) => value instanceof Set,
        serialize: (value: Set<unknown>, walk) => {
            const items: unknown[] = []

            for (const item of value) {
                const encoded = walk(item, "<item>")
                if (encoded.ok) items.push(encoded.value)
            }

            return { ok: true, value: items }
        },
        deserialize: (payload) => new Set((payload as unknown[]).map(decode)),
    },
}

/**
 * Encodes a value and wraps it in its tagged representation.
 * @param tag Codec to run.
 * @param value Value to encode.
 * @param walk Encoder for nested values.
 */
function applyCodec(tag: string, value: unknown, walk: Walk): Encoded {
    const payload = CODECS[tag].serialize(value as never, walk)
    return payload.ok ? { ok: true, value: { [TAG]: tag, value: payload.value } } : FAILED
}

/**
 * Converts a value to JSON-compatible data while preserving its type.
 * @param value Value to encode.
 * @param seen Objects on the current path, to break cycles.
 * @param path Variable path used in log messages.
 * @param dropped Tracks unsupported values.
 */
function encode(value: unknown, seen: WeakSet<object>, path: string, dropped: string[]): Encoded {
    if (value === null) return { ok: true, value: null }

    switch (typeof value) {
        case "string":
        case "boolean":
            return { ok: true, value }
        case "number":
            if (Number.isFinite(value)) return { ok: true, value }
            dropped.push(`${path} (${String(value)})`)
            return FAILED
        case "bigint":
            return applyCodec("bigint", value, NO_WALK)
        case "object":
            break
        default:
            dropped.push(`${path} (${typeof value})`)
            return FAILED
    }

    const obj = value as object
    if (seen.has(obj)) {
        dropped.push(`${path} (circular)`)
        return FAILED
    }
    seen.add(obj)

    try {
        const tag = Object.keys(CODECS).find((name) => CODECS[name].supports(obj))
        if (tag) return applyCodec(tag, obj, (item, suffix) => encode(item, seen, `${path}${suffix}`, dropped))

        if (Array.isArray(obj)) {
            // Use null to preserve subsequent array indices
            return {
                ok: true,
                value: obj.map((item, index) => {
                    const encoded = encode(item, seen, `${path}[${index}]`, dropped)
                    return encoded.ok ? encoded.value : null
                }),
            }
        }

        if (!isPlainObject(obj)) {
            dropped.push(`${path} (${obj.constructor?.name ?? "object"})`)
            return FAILED
        }

        const out: Record<string, unknown> = {}
        for (const [key, item] of Object.entries(obj)) {
            const encoded = encode(item, seen, `${path}.${key}`, dropped)
            if (encoded.ok) out[key] = encoded.value
        }

        // Escape objects whose keys could be mistaken for type tags
        return { ok: true, value: isTagged(obj) ? { [TAG]: "raw", value: out } : out }
    } finally {
        seen.delete(obj)
    }
}

/**
 * Rebuilds a value written by {@link encode}.
 * @param value Stored value.
 */
function decode(value: unknown): unknown {
    if (value === null || typeof value !== "object") return value

    if (Array.isArray(value)) return value.map(decode)

    const obj = value as Record<string, unknown>
    if (!isTagged(obj)) return decodeEntries(obj)

    const inner = obj.value

    // The payload's tag key is user data
    if (obj[TAG] === "raw") return decodeEntries(inner as Record<string, unknown>)

    // An unknown tag may belong to a newer schema
    return CODECS[obj[TAG]]?.deserialize(inner)
}

const decodeEntries = (obj: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(obj).map(([key, item]) => [key, decode(item)]))

function encodeRecord(source: Record<string, unknown>) {
    const kept: Record<string, unknown> = {}
    const dropped: string[] = []

    for (const [key, value] of Object.entries(source)) {
        const before = dropped.length
        const encoded = encode(value, new WeakSet(), key, dropped)

        if (encoded.ok) kept[key] = encoded.value
        else if (dropped.length === before) dropped.push(key)
    }

    return { kept, dropped }
}

/**
 * Serializes timer variables for restoration after a restart.
 * Preserves JSON values, dates, maps, sets, regular expressions and big integers.
 * Logs and skips unsupported values, including functions, custom class instances and Discord objects.
 * @param runtime Variables to serialize.
 * @param label Prefix for log messages, such as the name of the scheduling function.
 */
export function snapshotVars(
    runtime: {
        keywords?: Record<string, unknown>
        environment?: Record<string, unknown>
        localFunctions?: Record<string, ILocalFunctionData>
    },
    label: string
): IPersistedVars {
    const keywords = encodeRecord(runtime.keywords ?? {})
    const environment = encodeRecord(runtime.environment ?? {})

    const localFunctions = Object.fromEntries(
        Object.entries(runtime.localFunctions ?? {}).map(([fnName, data]) => [
            fnName,
            { code: data.code.rawValue, args: data.args } satisfies IPersistedLocalFunction,
        ])
    )

    const dropped = [...keywords.dropped, ...environment.dropped]
    if (dropped.length) {
        Logger.warn(`${label} | Not persisting non-serializable variables: ${dropped.join(", ")}`)
    }

    return {
        keywords: keywords.kept,
        environment: environment.kept,
        localFunctions,
    }
}

/**
 * Reads back a record written by {@link snapshotVars}.
 * @param source Stored record.
 * @param version Schema it was written under.
 */
export function restoreVars(source: Record<string, unknown> | undefined, version: number) {
    if (!source) return {}
    // Version 0 stores plain JSON without type tags
    if (version < 1) return { ...source }

    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(source)) {
        const decoded = decode(value)
        if (decoded !== undefined) out[key] = decoded
    }

    return out
}

/**
 * Restores `localFunctions` by recompiling the stored code and skipping functions that fail to compile.
 * @param stored Local functions as stored.
 * @param path Command path to compile against.
 * @param label Timer identifier for log messages.
 */
export function rehydrateLocalFunctions(
    stored: Record<string, IPersistedLocalFunction> | undefined,
    path: string | null | undefined,
    label: string
): Record<string, ILocalFunctionData> {
    const out: Record<string, ILocalFunctionData> = {}
    if (!stored) return out

    for (const [fnName, data] of Object.entries(stored)) {
        try {
            const compiled = Compiler.compile(data.code, path)
            out[fnName] = {
                args: data.args.slice(),
                code: {
                    value: compiled.code,
                    rawValue: data.code,
                    functions: compiled.functions,
                    resolve: compiled.resolve,
                } as IExtendedCompiledFunctionField,
            }
        } catch (err) {
            Logger.warn(`${label} | Dropping local function "${fnName}": failed to recompile`)
            Logger.untagged(err)
        }
    }

    return out
}
