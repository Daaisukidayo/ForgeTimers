import { ArgType, NativeFunction } from "@tryforge/forgescript";
declare const _default: NativeFunction<[{
    name: string;
    description: string;
    rest: false;
    required: true;
    type: ArgType.String;
}, {
    name: string;
    description: string;
    rest: false;
    required: true;
    type: ArgType.String;
}, {
    name: string;
    description: string;
    rest: false;
    required: true;
    type: ArgType.String;
    check: (name: string) => boolean;
}, {
    name: string;
    description: string;
    rest: false;
    type: ArgType.String;
}, {
    name: string;
    description: string;
    rest: false;
    type: ArgType.Boolean;
}, {
    name: string;
    description: string;
    rest: false;
    type: ArgType.Time;
    check: (ms: number) => boolean;
}, {
    name: string;
    description: string;
    rest: false;
    type: ArgType.Number;
    check: (limit: number) => boolean;
}, {
    name: string;
    description: string;
    rest: false;
    type: ArgType.String;
}], false>;
export default _default;
//# sourceMappingURL=setCron.d.ts.map