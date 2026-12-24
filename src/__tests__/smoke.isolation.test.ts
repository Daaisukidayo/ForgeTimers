import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { it } from "node:test"

it("isolates each pair of smoke boots and cleans up after them", () => {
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
    `
    const result = spawnSync(process.execPath, ["-e", script, join(__dirname, "client", "smokeRun.js")], {
        encoding: "utf8",
        timeout: 15000,
        env: { ...process.env, SMOKE_DOWNTIME: "0", SMOKE_ONLY: "", TOKEN: "" },
    })
    assert.equal(result.status, 0, result.stderr)
})
