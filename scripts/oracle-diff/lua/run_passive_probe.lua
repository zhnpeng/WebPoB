-- Reuse the batch runner's isolated profile, cache reset, skill and metric
-- selection. Its emit function captures print before suppressing PoB logging.
local emit = print
function print(line)
  if type(line) == "string" and line:sub(1, 1) == "{" then
    local json = require("dkjson")
    local record = json.decode(line)
    if record and record.ok and record.id then
      local env = assert(build.calcsTab.mainEnv)
      local output = build.calcsTab.mainOutput
      for _, key in ipairs({"ColdResist", "LightningResist", "SpellBlockChance", "ManaRegen", "BlockEffect", "EnergyShieldRegen"}) do
        local value = output[key]
        if type(value) == "number" and math.abs(value) < math.huge then record[key] = value end
      end
      record.allocated = {}
      record.variants, record.sets = {}, {}
      for id in pairs(assert(env.allocNodes)) do
        local node = build.spec.allocNodes[id]
        if node then
          record.sets[tostring(id)] = node.allocMode
          record.variants[tostring(id)] = (build.spec.hashOverrides[id] or node).variantEffectId
        end
        table.insert(record.allocated, tonumber(id))
      end
      table.sort(record.allocated)
      line = json.encode(record)
    end
  end
  emit(line)
end
dofile(assert(arg[3]))
