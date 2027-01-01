"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.copyVars = copyVars;
function copyVars(vars) {
    const copies = new WeakMap();
    function copy(value) {
        if (!value || typeof value !== "object")
            return value;
        if (copies.has(value))
            return copies.get(value);
        if (value instanceof Date || value instanceof RegExp) {
            const result = structuredClone(value);
            copies.set(value, result);
            return result;
        }
        const proto = Object.getPrototypeOf(value);
        if (proto === Map.prototype && value instanceof Map) {
            const result = new Map();
            copies.set(value, result);
            for (const [key, item] of value)
                result.set(copy(key), copy(item));
            return result;
        }
        if (proto === Set.prototype && value instanceof Set) {
            const result = new Set();
            copies.set(value, result);
            for (const item of value)
                result.add(copy(item));
            return result;
        }
        // Keep class instances such as Discord objects and Collections intact
        if (proto !== Array.prototype && proto !== Object.prototype && proto !== null)
            return value;
        const result = Array.isArray(value) ? new Array(value.length) : Object.create(proto);
        copies.set(value, result);
        for (const [key, item] of Object.entries(value)) {
            Object.defineProperty(result, key, {
                value: copy(item),
                enumerable: true,
                configurable: true,
                writable: true,
            });
        }
        return result;
    }
    return copy(vars);
}
//# sourceMappingURL=copyVars.js.map