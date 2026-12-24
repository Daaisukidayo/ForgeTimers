"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_child_process_1 = require("node:child_process");
const node_path_1 = require("node:path");
const node_test_1 = require("node:test");
(0, node_test_1.it)("isolates each pair of smoke boots and cleans up after them", () => {
    // Intercept the child before loading the runner to keep the test offline
    const script = `
        const assert=require("node:assert/strict")
        const {EventEmitter}=require("node:events")
        const {existsSync}=require("node:fs")
        const {PassThrough}=require("node:stream")
        const homes=[]
        require("node:child_process").spawn=(_,args,opts)=>{
            assert.notEqual(opts.cwd,process.cwd())
            assert.ok(existsSync(opts.cwd))
            homes.push(opts.cwd)
            const bot=new EventEmitter()
            bot.stdout=new PassThrough()
            bot.stderr=new PassThrough().end()
            bot.kill=()=>{}
            bot.exitCode=null
            bot.stdout.on("close",()=>bot.emit("close",0))
            bot.stdout.end(homes.length%2?"SMOKE:SEEDED":"SMOKE:PASS")
            return bot
        }
        process.on("exit",(code)=>{
            // An error thrown here would leave the exit code as it is
            process.exitCode=1
            assert.equal(homes.length,8)
            assert.equal(new Set(homes).size,4)
            homes.forEach((folder,i)=>{
                assert.equal(folder,homes[i^1])
                assert.ok(!existsSync(folder))
            })
            process.exitCode=code
        })
        require(process.argv[1])
    `;
    const result = (0, node_child_process_1.spawnSync)(process.execPath, ["-e", script, (0, node_path_1.join)(__dirname, "client", "smokeRun.js")], {
        encoding: "utf8",
        timeout: 15000,
        env: { ...process.env, SMOKE_DOWNTIME: "0", SMOKE_ONLY: "", TOKEN: "" },
    });
    strict_1.default.equal(result.status, 0, result.stderr);
});
//# sourceMappingURL=smoke.isolation.test.js.map