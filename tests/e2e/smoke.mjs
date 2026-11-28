/**
 * Lorekeeper end-to-end smoke test against a running Foundry VTT v14 world.
 *
 * Not part of `make check`: it needs a licensed Foundry server with the module
 * enabled in a disposable world (it seeds and then clears demo data).
 * See tests/e2e/README.md.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const URL = process.env.FOUNDRY_URL ?? "http://localhost:30000";
const GM = process.env.LK_GM_USER ?? "Gamemaster";
const PLAYER = process.env.LK_PLAYER_USER;
const PASSWORD = process.env.LK_PASSWORD ?? "";
const CODEX = "#lorekeeper-codex";

const results = [];
async function step(name, fn) {
  try {
    const detail = await fn();
    results.push(true);
    console.log(`ok   ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
  } catch (err) {
    results.push(false);
    console.log(`FAIL ${name}: ${err.message.split("\n")[0]}`);
  }
}

async function login(browser, userName) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`${URL}/join`);
  await page.selectOption("#join-username", { label: userName });
  if (PASSWORD) await page.fill("input[name=password]", PASSWORD);
  await page.click("button[name=join]");
  await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60_000 });
  return { page, errors };
}

const blockSelector = id => `${CODEX} article.lk-block[data-block-id='${id}']`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
try {
  const gm = await login(browser, GM);
  const { page } = gm;

  await step("module is active with block sheet and keybindings", () => page.evaluate(() => {
    if (!game.modules.get("lorekeeper")?.active) throw new Error("lorekeeper is not active in this world");
    if (!CONFIG.JournalEntryPage.sheetClasses["lorekeeper.block"]?.["lorekeeper.LorekeeperBlockPageSheet"]) {
      throw new Error("block page sheet not registered");
    }
    return [...game.keybindings.actions.keys()].filter(k => k.startsWith("lorekeeper"));
  }).then(keys => assert.deepEqual(keys.sort(), ["lorekeeper.closeCodex", "lorekeeper.toggleCodex"])));

  await step("seed demo data", () => page.evaluate(async () => {
    const api = game.modules.get("lorekeeper").api;
    await api.clearDemoData();
    return api.seedDemoData();
  }));

  await step("codex renders a themed index", async () => {
    await page.evaluate(() => game.modules.get("lorekeeper").api.open());
    await page.waitForSelector(`${CODEX} .lk-index-select`);
    assert.equal(await page.$eval(CODEX, el => el.dataset.theme), "clay-ember");
  });

  await step("keyboard focus survives entry selection", async () => {
    const second = page.locator(`${CODEX} .lk-index-select`).nth(1);
    const id = await second.getAttribute("id");
    await second.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(sel => document.querySelector(sel)?.getAttribute("aria-current") === "true", `#${id}`);
    assert.equal(await page.evaluate(() => document.activeElement?.id), id);
  });

  await step("keyboard focus survives cycling a quest objective", async () => {
    const quest = await page.evaluate(() => game.journal.find(j => j.flags.lorekeeper?.demo
      && j.flags.lorekeeper.tabData?.objectives?.length)?.id);
    await page.evaluate(id => game.modules.get("lorekeeper").api.openEntry("quests", id), quest);
    const button = page.locator(`${CODEX} [data-action='cycleObjective']`).first();
    const itemId = await button.getAttribute("data-item-id");
    await button.focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.itemId), itemId);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
  });

  await step("openEntry lands on its target even with an unrelated search active", async () => {
    const id = await page.evaluate(async () => {
      const app = foundry.applications.instances.get("lorekeeper-codex");
      app.searchQuery = "zzz-no-match";
      const target = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tab === "characters");
      await game.modules.get("lorekeeper").api.openEntry("characters", target.id);
      return target.id;
    });
    assert.equal(await page.getAttribute(`${CODEX} .lk-index-select[aria-current='true']`, "data-entry-id"), id);
  });

  await step("GM toggles a native secret in the codex and it persists to system.content", async () => {
    const ids = await page.evaluate(async () => {
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tab === "journal");
      const pg = entry.pages.contents[0];
      await pg.update({ "system.content": `${pg.system.content}<section class="secret" id="secret-e2e"><p>e2e secret</p></section>` });
      await game.modules.get("lorekeeper").api.openEntry("journal", entry.id);
      return { entry: entry.id, page: pg.id };
    });
    await page.click(`${CODEX} article[data-block-id='${ids.page}'] secret-block button.reveal`);
    await page.waitForFunction(i => game.journal.get(i.entry).pages.get(i.page).system.content
      .includes('class="secret revealed" id="secret-e2e"'), ids, { timeout: 5000 });
  });

  await step("native journal view toggles block secrets in system.content", async () => {
    const ids = await page.evaluate(async () => {
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tab === "journal");
      const pg = entry.pages.contents[0];
      await entry.sheet.render({ force: true, pageId: pg.id });
      return { entry: entry.id, page: pg.id };
    });
    await page.click(`article.journal-entry-page[data-page-id='${ids.page}'] secret-block:has(#secret-e2e) button.reveal`);
    await page.waitForFunction(i => /class="secret" id="secret-e2e"/.test(game.journal.get(i.entry).pages.get(i.page).system.content),
      ids, { timeout: 5000 });
    await page.evaluate(i => game.journal.get(i.entry).sheet.close(), ids);
  });

  await step("entry editor is a singleton", async () => {
    const count = await page.evaluate(async () => {
      const { LorekeeperEntryEditor } = await import("/modules/lorekeeper/scripts/apps/entry-editor.mjs");
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo);
      const first = LorekeeperEntryEditor.open({ entryId: entry.id });
      const second = LorekeeperEntryEditor.open({ entryId: entry.id });
      if (first !== second) throw new Error("open() returned two different editors");
      while (!first.rendered) await new Promise(r => setTimeout(r, 50));
      return document.querySelectorAll(".lorekeeper-editor").length;
    });
    assert.equal(count, 1);
  });

  await step("ESC closes the editor first, then the codex, never the main menu", async () => {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".lorekeeper-editor"), null, { timeout: 5000 });
    assert.ok(await page.$(CODEX), "codex closed together with the editor");
    await page.keyboard.press("Escape");
    await page.waitForFunction(sel => !document.querySelector(sel), CODEX, { timeout: 5000 });
    assert.equal(await page.evaluate(() => ui.menu.rendered), false);
  });

  await step("ESC in overlay mode releases controlled tokens before closing the codex", async () => {
    const token = await page.evaluate(() => canvas.ready ? canvas.tokens.placeables[0]?.id ?? null : null);
    if (!token) return "skipped: no token on the active scene";
    const previousMode = await page.evaluate(async id => {
      const previous = game.settings.get("lorekeeper", "displayMode");
      await game.settings.set("lorekeeper", "displayMode", "overlay");
      canvas.tokens.activate();
      canvas.tokens.get(id).control();
      await game.modules.get("lorekeeper").api.open();
      document.activeElement?.blur();
      return previous;
    }, token);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const first = await page.evaluate(sel => ({ codex: !!document.querySelector(sel), controlled: canvas.tokens.controlled.length }), CODEX);
    await page.keyboard.press("Escape");
    await page.waitForFunction(sel => !document.querySelector(sel), CODEX, { timeout: 5000 });
    await page.evaluate(mode => game.settings.set("lorekeeper", "displayMode", mode), previousMode);
    assert.deepEqual(first, { codex: true, controlled: 0 });
  });

  await step("native block page sheet renders in edit mode", () => page.evaluate(async () => {
    const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.pages.size > 1);
    const pg = entry.pages.contents[0];
    await pg.sheet.render({ force: true, mode: 2 });
    const hasEditor = Boolean(pg.sheet.element.querySelector("prose-mirror"));
    await pg.sheet.close();
    if (!hasEditor) throw new Error("edit mode has no prose-mirror");
    return pg.sheet.constructor.name;
  }));

  if (PLAYER) {
    const target = await page.evaluate(() => {
      const e = game.journal.find(j => j.flags.lorekeeper?.demo && j.ownership.default >= 2
        && j.pages.some(p => p.ownership.default === 0) && j.pages.some(p => p.ownership.default >= 2));
      return {
        id: e.id,
        tab: e.flags.lorekeeper.tab,
        locked: e.pages.filter(p => p.ownership.default === 0).map(p => p.id)
      };
    });
    const player = await login(browser, PLAYER);

    await step("player sees no GM controls or locked blocks and marks the entry read", async () => {
      await player.page.evaluate(t => game.modules.get("lorekeeper").api.openEntry(t.tab, t.id), target);
      await player.page.waitForSelector(`${CODEX} article.lk-block`);
      await player.page.waitForFunction(t => game.user.getFlag("lorekeeper", "readRevisions")?.[t.id]
        === game.journal.get(t.id).getFlag("lorekeeper", "lastRevealedAt"), target, { timeout: 5000 });
      const view = await player.page.evaluate(t => {
        const el = document.querySelector("#lorekeeper-codex");
        return {
          gmControls: el.querySelectorAll("[data-action='editEntry'],[data-action='newBlock']").length,
          lockedRendered: t.locked.filter(id => el.querySelector(`article.lk-block[data-block-id='${id}']`)).length
        };
      }, target);
      assert.deepEqual(view, { gmControls: 0, lockedRendered: 0 });
    });

    await step("GM reveal notifies the player and re-renders the codex", async () => {
      await page.evaluate(async t => {
        const { setBlockRevealed } = await import("/modules/lorekeeper/scripts/data/repository.mjs");
        await setBlockRevealed(t.id, t.locked[0], true);
      }, target);
      await player.page.waitForSelector(".lorekeeper-toast", { timeout: 5000 });
      await player.page.waitForSelector(blockSelector(target.locked[0]), { timeout: 5000 });
    });

    await step("player session has no console errors", () => assert.deepEqual(player.errors, []));
  }

  await step("clear demo data", () => page.evaluate(() => game.modules.get("lorekeeper").api.clearDemoData()));
  await step("GM session has no console errors", () => assert.deepEqual(gm.errors, []));
} finally {
  await browser.close();
}

const failed = results.filter(ok => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
