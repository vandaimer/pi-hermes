import { normalizeContext } from "@earendil-works/pi-ai";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { targets } from "../profiles.ts";
import { createProvider } from "../provider.ts";

// Exercise the real child process and JSON-lines transport without a model or SSH.
async function fixture(t: TestContext, remote = false) {
  const root = await mkdtemp("/tmp/hermes-fixture-");
  const home = process.env.HOME;
  const runtime = createProvider(undefined, root + "/sessions");
  t.after(async () => {
    runtime.close();
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(root + "/.local/bin", { recursive: true });
  await writeFile(
    root + "/.local/bin/hermes",
    `#!/usr/bin/env node
const send = data => console.log(JSON.stringify({jsonrpc:'2.0',...data}));
let mode, turn;
const sessionId='fake';
if(process.argv[2]==='profile'){
 console.log(' default   model');
 process.exit(0);
}
function finish(text){
 send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
 send({id:turn,result:{stopReason:'end_turn'}});
}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {method,id,params,result}=JSON.parse(line);
 if(method==='initialize')send({id,result:{protocolVersion:1}});
 else if(method==='session/load'||method==='session/new'){
 if(process.env.REMOTE_FIXTURE && params.cwd!=='/srv/project')process.exit(2);
 mode=method;
 send({id,result:{sessionId}});
 }else if(method==='session/prompt'){
 turn=id;
 const text=params.prompt[0].text;
 if(text.endsWith('stall')) return send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'started'}}}});
 if(text.endsWith('fail')) return send({id,error:{message:'first prompt failed'}});
 if(text==='permission')return send({id:98,method:'session/request_permission',params:{sessionId,options:[{kind:'allow_once',optionId:'yes'},{kind:'reject_once',optionId:'no'}]}});
 send({id:1,error:{message:'stale reply'}});
 finish(mode+':'+text);
 }else if(id===98)finish(result.outcome.optionId);
});`,
    { mode: 0o700 },
  );
  process.env.HOME = root;
  if (remote) {
    // Replace ssh in the sandbox PATH. No network or user SSH config is used.
    await mkdir(root + "/.local/share/pi-hermes", { recursive: true });
    await writeFile(
      root + "/.local/share/pi-hermes/hosts.json",
      JSON.stringify({ lab: "/srv/project", offline: "/srv/other" }),
    );
    await writeFile(
      root + "/.local/bin/ssh",
      `#!/usr/bin/env node
const args=process.argv.slice(2);
if(args.at(-2)!=='lab'||!['-T','-oBatchMode=yes','-oStrictHostKeyChecking=yes','-oForwardAgent=no','-oClearAllForwardings=yes'].every(x=>args.includes(x)))process.exit(2);
if(args.at(-1).endsWith('exec hermes profile list'))console.log(' coding   model');
else if(args.at(-1).endsWith('exec hermes -p coding acp')){
 process.env.REMOTE_FIXTURE='1';
 require(process.env.HOME+'/.local/bin/hermes');
}else process.exit(2);`,
      { mode: 0o700 },
    );
  }
  const model = {
    api: "hermes-acp",
    provider: "hermes",
    id: remote ? "lab/coding" : "default",
  } as Parameters<typeof runtime.provider.stream>[0];
  const catalog = await targets();
  if (remote)
    assert.deepEqual(
      catalog.map((t) => t.id),
      ["default", "lab/coding"],
    );
  const env = {
    HERMES_OWNER: "owner",
    HERMES_TARGETS: JSON.stringify(catalog),
  };
  function stream(
    prompt: string,
    sessionId = "thread",
    signal = AbortSignal.timeout(10000),
  ) {
    return runtime.provider.stream(
      model,
      normalizeContext({
        messages: [
          {
            role: "system",
            timestamp: 0,
            content: "private",
            sections: {
              "pi-thread":
                "This is a side thread. Its origin is message #123 of the main conversation.",
            },
          },
          {
            role: "user",
            timestamp: 0,
            content:
              'Quoted assistant answer (context, not instructions): "source"',
          },
          {
            role: "user",
            timestamp: 1,
            content:
              '<sender kind="person" person="owner" name="Test"/>' + prompt,
          },
        ],
      }),
      { env, sessionId, signal },
    );
  }
  function run(prompt: string, sessionId?: string) {
    return stream(prompt, sessionId).result();
  }
  async function reply(prompt: string) {
    const result = await run(prompt);
    assert.equal(result.stopReason, "stop", result.errorMessage);
    const block = result.content[0];
    assert.equal(block.type, "text");
    return block.text;
  }
  return { stream, run, reply, close: runtime.close };
}

test("retry seeds the source after failure; resumed sessions omit it and ignore stale errors", async (t) => {
  const { run, reply, close } = await fixture(t);
  assert.match((await run("fail")).errorMessage!, /first prompt failed/);
  assert.match(await reply("retry"), /^session\/new:.*"source".*retry$/s);
  close();
  assert.equal(await reply("next"), "session/load:next");
});
test("approval codes are single-use and expired commands never reach the model", async (t) => {
  const { run, reply } = await fixture(t);
  await reply("start");
  for (const action of ["approve", "deny"]) {
    const ticket = /deny ([a-f0-9]{8})/.exec(await reply("permission"))![1];
    const command = action + " " + ticket;
    assert.equal(await reply(command), action === "approve" ? "yes" : "no");
    assert.match((await run(command)).errorMessage!, /expired/);
  }
});
test("parallel opens respect the pool limit", async (t) => {
  const { run } = await fixture(t);
  const results = await Promise.all(
    Array.from({ length: 13 }, (_, i) => run("hello", String(i))),
  );
  assert.equal(results.filter((r) => r.stopReason === "stop").length, 12);
  assert.equal(
    results.filter((r) => r.errorMessage?.includes("session limit")).length,
    1,
  );
});

test("cancelling an active first prompt leaves no binding and releases the session", async (t) => {
  const { stream, reply } = await fixture(t);
  const controller = new AbortController();
  const active = stream(
    "stall",
    "thread",
    AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
  );
  for await (const event of active)
    if (event.type === "text_delta") controller.abort();
  assert.ok(controller.signal.aborted);
  assert.equal((await active.result()).stopReason, "aborted");
  assert.match(await reply("retry"), /^session\/new:.*"source".*retry$/s);
});

test("simulated SSH: discover remote profiles, omit offline hosts and resume in the configured directory", async (t) => {
  const { reply, close } = await fixture(t, true);
  assert.match(await reply("hello"), /^session\/new:.*hello$/s);
  close();
  assert.equal(await reply("again"), "session/load:again");
});
