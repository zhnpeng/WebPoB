import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Build } from "@webpob/core";

afterEach(() => vi.unstubAllGlobals());

it.each(["unavailable", "null", "empty"] as const)(
  "rejects %s unique catalogs without freezing an incomplete WeGame reference, then retries in a fresh worker",
  async (failure) => {
    vi.resetModules();
    const mainData = await import("@webpob/data");
    const { useWebPobStore } = await import("../store/useWebPobStore");
    const { ReferenceComparisonController, defaultReferenceServices } = await import("../utils/referenceComparison");
    const codec = await import("@webpob/codec");
    const codeBuild = mainData.getSampleBuild("poe2");
    const documents = [codec.buildToPobXml(codeBuild), codec.encodeBuildToPobCode(codeBuild)];
    const initial = useWebPobStore.getState();
    expect(initial.build.game).toBe("poe1");
    const registries = (["poe1", "poe2"] as const).map((game) => ({
      game,
      tree: mainData.getTreeForGame(game),
      gems: mainData.getGemsForGame(game),
      classes: mainData.getClassesForGame(game),
      uniques: mainData.getUniquesForGame(game),
    }));
    const unchanged = () => {
      const current = useWebPobStore.getState();
      expect(current.build).toBe(initial.build);
      expect(current.past).toBe(initial.past);
      expect(current.future).toBe(initial.future);
      for (const registry of registries) {
        expect(mainData.getTreeForGame(registry.game)).toBe(registry.tree);
        expect(mainData.getGemsForGame(registry.game)).toBe(registry.gems);
        expect(mainData.getClassesForGame(registry.game)).toBe(registry.classes);
        expect(mainData.getUniquesForGame(registry.game)).toBe(registry.uniques);
      }
    };
    expect(mainData.getUniquesForGame("poe2")).toEqual([]);
    const dataRoot = path.resolve("apps/web/public/data");
    const uniques = JSON.parse(fs.readFileSync(path.join(dataRoot, "poe2-uniques.json"), "utf8"));
    expect(uniques.uniques.find((entry: { en: string; zh: string }) => entry.en === "The Anvil")?.zh).toBe("信念之砧");
    let missing = true;
    let waitUniques: Promise<Response> | null = null;
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const raw = String(input), url = new URL(raw, "https://example.test");
      const endpoint = (url.searchParams.get("url") ?? raw).split("/").at(-1)!;
      calls.push(endpoint);
      if (endpoint.startsWith("Get")) {
        const bodies: Record<string, object> = {
          GetRoleInfo: { role: { role_id: "42", name: "Synthetic Unique Reference", level: 95, class_name: "Stormweaver" } },
          GetTalentTree: { talent_tree: { hashes: [] } },
          GetEquipments: { equipments: [{
            id: "synthetic-anvil", inventoryId: "Amulet", frameType: 3,
            rarity: "Unique", name: "信念之砧", baseType: "血岩项链",
            implicitMods: [{ description: "+35 to maximum Life" }],
          }] },
          GetSkills: { skills: [] },
        };
        return Response.json({ result: { error_code: 0 }, ...(bodies[endpoint] ?? {}) });
      }
      const file = path.basename(url.pathname);
      if (file === "poe2-uniques.json") {
        if (waitUniques) return waitUniques;
        if (missing) {
          if (failure === "unavailable") return new Response("Unavailable", { status: 503 });
          return Response.json(failure === "null" ? null : { game: "poe2", count: 0, uniques: [] });
        }
      }
      const local = path.join(dataRoot, file);
      if (!fs.existsSync(local)) throw new Error(`Unexpected test data request: ${file}`);
      return new Response(fs.readFileSync(local), { headers: { "content-type": "application/json" } });
    }));

    // Each invocation installs a new worker module graph, including fresh loader
    // flags/registries. No failed or successful worker cache can mask the retry.
    const jobs: Promise<void>[] = [];
    let workerCount = 0;
    const freshWorker = async () => {
      await Promise.all(jobs);
      vi.resetModules();
      const host = {
        onmessage: undefined as unknown as (event: { data: unknown }) => Promise<void>,
        postMessage: (_message: unknown) => {},
      };
      vi.stubGlobal("self", host);
      await import("./importPob.worker");
      const workerData = await import("@webpob/data");
      expect(workerData.getUniquesForGame("poe2")).toEqual([]);
      let current: InlineWorker;
      const forwarded: Array<{ ok: boolean }> = [];
      class InlineWorker {
        onmessage: ((event: { data: unknown }) => void) | null = null;
        onerror: ((event: { message: string }) => void) | null = null;
        terminated = false;
        constructor() { current = this; workerCount++; }
        postMessage(message: unknown) {
          jobs.push(host.onmessage({ data: message }).catch((error) => this.onerror?.({ message: String(error) })));
        }
        terminate() { this.terminated = true; }
      }
      host.postMessage = (message) => {
        if (!current.terminated) {
          forwarded.push(message as { ok: boolean });
          current.onmessage?.({ data: message });
        }
      };
      vi.stubGlobal("Worker", InlineWorker);
      return { terminated: () => current.terminated, forwarded };
    };
    const input = "https://www.wegame.com.cn/helper/poe2/#/share/SyntheticUnique00000000001";
    const controller = new ReferenceComparisonController();
    const resolve = () => controller.resolve(input, initial.build, "en", "https://example.test/api/proxy");
    const failedWorker = await freshWorker();
    await expect(resolve()).rejects.toThrow(/unique catalog unavailable/i);
    expect(failedWorker.terminated()).toBe(true);
    expect(failedWorker.forwarded).toEqual([expect.objectContaining({ ok: false })]);
    expect(calls.some((call) => call.startsWith("Get"))).toBe(false);
    unchanged();

    // The stricter requirement is confined to WeGame finalization. Existing
    // raw XML and encoded code imports retain their optional-catalog behavior.
    for (const document of documents) {
      const documentWorker = await freshWorker();
      const imported = await defaultReferenceServices.import(document);
      expect(imported.game).toBe("poe2");
      expect(imported.build.classId).toBe(codeBuild.classId);
      expect(documentWorker.terminated()).toBe(true);
      unchanged();
    }

    missing = false;
    const successfulWorker = await freshWorker();
    const result = await resolve();
    expect(result?.reference.items[result.reference.equipped.Amulet!]).toMatchObject({
      name: "The Anvil", baseName: "Bloodstone Amulet", rarity: "UNIQUE",
    });
    expect(Object.isFrozen(result?.reference)).toBe(true);
    expect(result?.pair).toBeNull();
    expect(successfulWorker.terminated()).toBe(true);
    expect(workerCount).toBe(4);
    unchanged();

    // Clear while the next fresh worker is awaiting unique hydration. A late
    // catalog/RPC completion must never reach the client or freeze a reference.
    let release!: (response: Response) => void;
    waitUniques = new Promise((resolve) => { release = resolve; });
    const uniqueCallsBefore = calls.filter((call) => call.startsWith("poe2-uniques.json")).length;
    const cancelledWorker = await freshWorker();
    const pending = resolve();
    await vi.waitFor(() => expect(calls.filter((call) => call.startsWith("poe2-uniques.json")).length).toBeGreaterThan(uniqueCallsBefore));
    controller.invalidate();
    await expect(pending).resolves.toBeNull();
    expect(cancelledWorker.terminated()).toBe(true);
    release(Response.json(uniques));
    await Promise.all(jobs);
    expect(cancelledWorker.forwarded).toEqual([]);
    expect(workerCount).toBe(5);
    unchanged();
  },
);

it("uses the actual default remote service and hydrated isolated worker for a cold cross-game WeGame reference", async () => {
  // Retain the main realm module graph, then instantiate an independent worker
  // module graph. No data loader, WeGame parser or default remote service is mocked.
  vi.resetModules();
  const mainData = await import("@webpob/data");
  const { useWebPobStore } = await import("../store/useWebPobStore");
  const { defaultReferenceServices, ReferenceComparisonController } =
    await import("../utils/referenceComparison");
  const mainBuild = useWebPobStore.getState().build;
  const mainHistory = [
    useWebPobStore.getState().past,
    useWebPobStore.getState().future,
  ];
  const mainGems = mainData.getGemsForGame("poe2");
  const mainTree = mainData.getTreeForGame("poe2");
  const mainClasses = mainData.getClassesForGame("poe2");
  expect(mainBuild.game).toBe("poe1");
  expect(mainData.hasOfficialTreeLoaded("poe2")).toBe(false);
  const dataRoot = path.resolve("apps/web/public/data");
  const payload = JSON.parse(
    fs.readFileSync(path.join(dataRoot, "poe2-gems.json"), "utf8"),
  );
  const fullOnly = payload.gems.find(
    (gem: { id: string; en: string; cat: string }) =>
      gem.cat === "active" &&
      !mainGems.some(
        (fallback) => fallback.id === gem.id || fallback.name.en === gem.en,
      ),
  );
  expect(fullOnly).toBeDefined();
  const treePayload = JSON.parse(
    fs.readFileSync(path.join(dataRoot, "poe2-tree-0_5.json"), "utf8"),
  );
  const allocated = treePayload.nodes.find(
    (node: { id: number }) =>
      node.id !== treePayload.classStartNodeIds.Sorceress,
  ).id;
  const calls: string[] = [];
  let waitRole: Promise<Response> | null = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const raw = String(input),
        url = new URL(raw, "https://example.test");
      const target = url.searchParams.get("url") ?? raw;
      const endpoint = target.split("/").at(-1)!;
      calls.push(endpoint);
      if (endpoint.startsWith("Get")) {
        if (endpoint === "GetRoleInfo" && waitRole) return waitRole;
        const bodies: Record<string, unknown> = {
          GetRoleInfo: {
            role: {
              role_id: "42",
              name: "Synthetic Reference",
              level: 95,
              class_name: "Stormweaver",
            },
          },
          GetTalentTree: { talent_tree: { hashes: [allocated] } },
          GetEquipments: {
            equipments: [
              {
                id: "synthetic-helmet",
                inventoryId: "Helm",
                frameType: 2,
                rarity: "Rare",
                name: "Synthetic Helm",
                baseType: "Gold Circlet",
                explicitMods: [{ description: "+80 to maximum Life" }],
              },
            ],
          },
          GetSkills: {
            skills: [
              {
                inventoryId: "SkillSlots",
                baseType: fullOnly.en,
                properties: [{ name: "等级", values: [["21", 1]] }],
              },
            ],
          },
        };
        return Response.json({
          result: { error_code: 0 },
          ...((bodies[endpoint] as object) ?? {}),
        });
      }
      const file = path.basename(url.pathname);
      const local = path.join(dataRoot, file);
      if (!fs.existsSync(local))
        throw new Error(`Unexpected test data request: ${file}`);
      return new Response(fs.readFileSync(local), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
  vi.resetModules();
  const host = {
    onmessage: undefined as unknown as (event: {
      data: unknown;
    }) => Promise<void>,
    postMessage: (_message: unknown) => {},
  };
  vi.stubGlobal("self", host);
  await import("./importPob.worker");
  let current: InlineWorker;
  const jobs: Promise<void>[] = [];
  class InlineWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    terminated = false;
    constructor() {
      current = this;
    }
    postMessage(message: unknown) {
      jobs.push(
        host.onmessage({ data: message }).catch((error) => {
          this.onerror?.({ message: String(error) });
        }),
      );
    }
    terminate() {
      this.terminated = true;
    }
  }
  host.postMessage = (message) => {
    if (!current.terminated) current.onmessage?.({ data: message });
  };
  vi.stubGlobal("Worker", InlineWorker);
  const input =
    "https://www.wegame.com.cn/helper/poe2/#/share/SyntheticReference0000000001";
  const reference = (await defaultReferenceServices.remote(
    input,
    "https://example.test/api/proxy",
    () => true,
  )) as Build;
  expect(reference.classId).toBe("Sorceress");
  expect(reference.ascendancyId).toBe("Stormweaver");
  expect(reference.tree.treeVersion).toBe("1_0");
  expect(reference.tree.allocatedNodeIds).toContain(allocated);
  expect(
    reference.skills.some((group) =>
      group.gems.some((gem) => gem.gemId === fullOnly.id && gem.level === 21),
    ),
  ).toBe(true);
  expect(
    Object.values(reference.items).some(
      (item) =>
        item.baseName === "Gold Circlet" &&
        item.explicits.includes("+80 to maximum Life"),
    ),
  ).toBe(true);
  expect(
    calls.findIndex((call) => call.startsWith("poe2-gems.json")),
  ).toBeGreaterThanOrEqual(0);
  expect(
    calls.findIndex((call) => call.startsWith("poe2-gems.json")),
  ).toBeLessThan(calls.indexOf("GetRoleInfo"));
  expect(mainData.getGemsForGame("poe2")).toBe(mainGems);
  expect(mainData.getTreeForGame("poe2")).toBe(mainTree);
  expect(mainData.getClassesForGame("poe2")).toBe(mainClasses);
  expect(mainData.hasOfficialTreeLoaded("poe2")).toBe(false);
  expect(useWebPobStore.getState().build).toBe(mainBuild);
  expect([
    useWebPobStore.getState().past,
    useWebPobStore.getState().future,
  ]).toEqual(mainHistory);
  let release!: (response: Response) => void;
  waitRole = new Promise((resolve) => {
    release = resolve;
  });
  const rolesBefore = calls.filter((call) => call === "GetRoleInfo").length;
  const controller = new ReferenceComparisonController();
  const pending = controller.resolve(
    input,
    mainBuild,
    "en",
    "https://example.test/api/proxy",
  );
  // Wait for this request to enter its real RPC boundary, then clear it.
  await vi.waitFor(() =>
    expect(calls.filter((call) => call === "GetRoleInfo").length).toBeGreaterThan(rolesBefore),
  );
  expect(current!.terminated).toBe(false);
  controller.invalidate();
  await expect(pending.catch(() => null)).resolves.toBeNull();
  expect(current!.terminated).toBe(true);
  release(
    Response.json({
      result: { error_code: 0 },
      role: { role_id: "42", name: "obsolete", class_name: "Stormweaver" },
    }),
  );
  waitRole = null;
  await Promise.all(jobs);
  expect(useWebPobStore.getState().build).toBe(mainBuild);
});
