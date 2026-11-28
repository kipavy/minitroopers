import { test } from "node:test";
import assert from "node:assert/strict";
import { armyByHost } from "../src/repo.ts";
import { create, setup, type Env } from "./helpers.ts";

// HQ battle box on a recharge weekend, version F (spec 2026-11-25-recharge-week-end-design.md §4).
// 2026-11-28 = « recharge seule », 2026-12-12 = « ×3 seul », 2026-11-25 = Wednesday. Paris = UTC+1.
const local = (day: string, h: number, mi = 0): number => Date.parse(`${day}T${String(h - 1).padStart(2, "0")}:${String(mi).padStart(2, "0")}:00Z`);
const SAT = "2026-11-28";

async function hqAt(t: number, battles: number[] = [], lost: number[] = []): Promise<{ html: string; box: string; row: string }> {
  const env: Env = setup("path");
  env.clock.t = t;
  const cl = env.client();
  assert.equal((await create(env, cl, "Warp", { part: "0" })).status, 302);
  const id = armyByHost(env.db, "warp")!.id;
  const day = new Date(t + 3_600_000).toISOString().slice(0, 10);
  const input = JSON.stringify({ attackerSide: 0 });
  battles.forEach((at, i) => {
    env.db
      .prepare("INSERT INTO battles(day, attacker_id, defender_id, defender_ref, input, winner, kind, opp, reward, created_at) VALUES (?, ?, NULL, 'x', ?, ?, 'battle', 'x', 2, ?)")
      .run(day, id, input, lost.includes(i) ? 1 : 0, at);
  });
  const html = await (await cl.req("/a/warp/hq", { host: "localhost" })).text();
  const box = html.split('<h1 class="hbox">Mission :')[0]!.split('<h1 class="hbox">Bataille</h1>')[1] ?? "";
  const row = box.split('<div class="reserve-row">')[1]?.split('<div class="hqtip">')[0] ?? "";
  return { html: html.replaceAll("&#39;", "'"), box: box.replaceAll("&#39;", "'"), row };
}
const ready = (row: string): number => row.split('<div class="b bgo2"><div class="b_right bgo2_right"><a href="/a/warp/b/opp"').length - 1;
const count = (s: string, part: string): number => s.split(part).length - 1;
const dayTiles = (box: string): number => [...box.split('<div class="reserve-row">')[0]!.matchAll(/<div class="b (bgo2|bwin|bdefeat)">/g)].length;

test("recharge Saturday 10:30, no battle: the reserve row has 3 ready GO (cap), base text", async () => {
  const p = await hqAt(local(SAT, 10, 30));
  assert.ok(p.box.includes('<div class="reserve-row">'));
  assert.equal(ready(p.row), 3);
  assert.equal(count(p.row, "recharging"), 0);
  assert.ok(p.box.includes("Il te reste 8 batailles (3 en réserve) !"));
  assert.ok(p.html.includes('<div class="box2 reserve">'));
  assert.ok(p.box.includes('<div class="action bcount5 reserve">'));
});

test("5 base battles then 1 from the reserve: 2 ready + its result recharging until 12:00, 5 day tiles, total text", async () => {
  const battles = [...Array.from({ length: 5 }, () => local(SAT, 9)), local(SAT, 10, 20)];
  const p = await hqAt(local(SAT, 10, 30), battles, [5]);
  assert.equal(ready(p.row), 2);
  assert.equal(count(p.row, 'class="b bdefeat recharging"'), 1);
  assert.ok(p.row.includes('href="/a/warp/b/view/bat6"'));
  assert.ok(p.row.includes(`data-to="${local(SAT, 12)}"`));
  assert.ok(p.row.includes(`data-from="${local(SAT, 10)}"`));
  assert.ok(p.row.includes('style="--p:'));
  assert.equal(count(p.row, '<span class="clock">'), 1);
  assert.equal(dayTiles(p.box), 5);
  assert.equal(count(p.box.split('<div class="reserve-row">')[0]!, '<div class="b bwin">'), 5);
  assert.ok(p.box.includes("Réserve : 2 batailles sur 3 !"));
});

test("base left and a reserve: the text counts both (Killian, 2026-11-28)", async () => {
  const p = await hqAt(local(SAT, 10, 30), [local(SAT, 9), local(SAT, 9, 5)]);
  assert.ok(p.box.includes("Il te reste 6 batailles (3 en réserve) !"));
  const one = await hqAt(local(SAT, 2, 30), Array.from({ length: 4 }, () => local(SAT, 2, 10)));
  assert.ok(one.box.includes("Il te reste 2 batailles (1 en réserve) !"));
});

test("empty reserve with a recharge to come: the 3 results, the oldest recharging, « Prochaine bataille dans »", async () => {
  const battles = [...Array.from({ length: 5 }, () => local(SAT, 9)), ...Array.from({ length: 3 }, (_, i) => local(SAT, 10, 20 + i))];
  const p = await hqAt(local(SAT, 10, 30), battles, [6]);
  assert.equal(ready(p.row), 0);
  assert.equal(count(p.row, "recharging"), 1);
  assert.equal(count(p.row, 'class="b bgo2 empty"'), 0);
  const cells = p.row.split('<div class="b ').slice(1).map((c) => c.split('"')[0]!.split(" ")[0]!);
  assert.deepEqual(cells, ["bwin", "bdefeat", "bwin"]);
  assert.ok(p.row.startsWith('<div class="b bwin recharging"'));
  for (const n of [6, 7, 8]) assert.ok(p.row.includes(`href="/a/warp/b/view/bat${n}"`), String(n));
  assert.match(p.box, /Prochaine bataille dans\s*<img src="\/img\/anim_small_chrono\.gif"\/>/);
});

test("more reserve battles than slots: only the latest ones show", async () => {
  // 5 base at 09:00, 3 reserve at 10:20, then 1 more after the 12:00 recharge
  const battles = [...Array.from({ length: 5 }, () => local(SAT, 9)), ...Array.from({ length: 3 }, () => local(SAT, 10, 20)), local(SAT, 12, 5)];
  const p = await hqAt(local(SAT, 12, 30), battles);
  assert.equal(ready(p.row), 0);
  for (const n of [7, 8, 9]) assert.ok(p.row.includes(`/b/view/bat${n}"`), String(n));
  assert.ok(!p.row.includes("/b/view/bat6\""));
});

test("night before the first recharge, nothing in the reserve: grey recharging tile then 2 empty", async () => {
  const p = await hqAt(local(SAT, 1, 30));
  assert.equal(count(p.row, 'class="b bgo2 recharging"'), 1);
  assert.equal(count(p.row, 'class="b bgo2 empty"'), 2);
  assert.ok(p.row.startsWith('<div class="b bgo2 recharging"'));
  assert.ok(p.box.includes("Il te reste 5 batailles aujourd'hui !"));
});

test("22:30 with 1 left in the reserve: 1 GO then the 2 results, nothing recharging", async () => {
  const battles = [...Array.from({ length: 5 }, () => local(SAT, 9)), local(SAT, 22, 10), local(SAT, 22, 11)];
  const p = await hqAt(local(SAT, 22, 30), battles);
  assert.equal(ready(p.row), 1);
  assert.equal(count(p.row, 'class="b bwin"'), 2);
  assert.equal(count(p.row, 'class="b bgo2 empty"'), 0);
  assert.equal(count(p.row, "recharging"), 0);
  assert.ok(p.box.includes("Réserve : 1 bataille sur 3 !"));
});

test("everything played after 22:00: the 3 results and « Tu as terminé tes batailles du jour ! »", async () => {
  const battles = [...Array.from({ length: 5 }, () => local(SAT, 9)), ...Array.from({ length: 3 }, () => local(SAT, 22, 10))];
  const p = await hqAt(local(SAT, 22, 30), battles);
  assert.equal(count(p.row, 'class="b bwin"'), 3);
  assert.equal(count(p.row, 'class="b bgo2 empty"'), 0);
  assert.ok(p.box.includes("Tu as terminé tes batailles du jour !"));
});

test("a ×3-only weekend and a weekday: no reserve row, the battle box as before", async () => {
  for (const t of [local("2026-12-12", 10, 30), local("2026-11-25", 10, 30)]) {
    const p = await hqAt(t);
    assert.ok(!p.html.includes("reserve-row"));
    assert.ok(!p.html.includes("box2 reserve"));
    assert.ok(p.box.includes('<div class="action bcount5">'));
    assert.ok(!p.html.includes("/js/reserve.js"));
  }
});

test("the live script is included only with the reserve row", async () => {
  assert.ok((await hqAt(local(SAT, 10, 30))).html.includes('<script type="text/javascript" src="/js/reserve.js?v='));
});
