import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Build } from "@webpob/core";

afterEach(() => vi.unstubAllGlobals());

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
  expect(reference.tree.treeVersion).toBe("0_5");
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
