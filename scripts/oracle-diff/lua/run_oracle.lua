-- WebPoB Official PathOfBuilding Oracle Runner
-- Executes inside `.cache/upstream-pob/src` (or `.cache/upstream-pob2/src`) via LuaJIT.
-- Usage: luajit /path/to/run_oracle.lua /path/to/input.xml

-- HeadlessWrapper stubs `Inflate` to return "", which breaks compressed Timeless Jewel `.zip` LUTs.
-- Provide real zlib decompression via LuaJIT FFI (`libz`) so upstream Timeless LUTs evaluate faithfully.
local function installInflate()
  local okFfi, ffi = pcall(require, "ffi")
  if okFfi then
    pcall(ffi.cdef, [[
      int uncompress(uint8_t *dest, unsigned long *destLen, const uint8_t *source, unsigned long sourceLen);
    ]])
    local okZ, zlib = pcall(ffi.load, "z")
    if okZ then
      function Inflate(compressed)
        if type(compressed) ~= "string" or #compressed == 0 then return "" end
        local srcLen = #compressed
        local cap = math.max(srcLen * 8, 4 * 1024 * 1024)
        while cap <= 256 * 1024 * 1024 do
          local dest = ffi.new("uint8_t[?]", cap)
          local destLen = ffi.new("unsigned long[1]", cap)
          local rc = zlib.uncompress(dest, destLen, ffi.cast("const uint8_t *", compressed), srcLen)
          if rc == 0 then
            return ffi.string(dest, destLen[0])
          elseif rc == -5 then
            cap = cap * 2
          else
            break
          end
        end
        error("Invalid or oversized compressed jewel table")
      end
    end
  end
end

if ... == "--install-inflate" then return installInflate() end

local xmlPath = arg[1]
if not xmlPath then
  io.stderr:write("Usage: luajit run_oracle.lua <xmlPath>\n")
  os.exit(1)
end

-- Strip PathOfBuilding's `#@` preprocessor header for standard LuaJIT
function loadfile(path)
  local f, err = io.open(path, "r")
  if not f then return nil, err end
  local s = f:read("*a")
  f:close()
  s = s:gsub("^#@[^\r\n]*", "--")
  return loadstring(s, "@" .. path)
end

function dofile(path)
  local fn, err = loadfile(path)
  if not fn then error(err) end
  return fn()
end

-- Suppress noisy stdout during PoB initialization by redirecting print temporarily
local origPrint = print
local logs = {}
print = function(...)
  local parts = {}
  for i = 1, select("#", ...) do
    parts[i] = tostring(select(i, ...))
  end
  logs[#logs + 1] = table.concat(parts, "\t")
end

dofile("HeadlessWrapper.lua")

installInflate()

local f, err = io.open(xmlPath, "r")
if not f then
  io.stderr:write("Failed to open XML: " .. tostring(err) .. "\n")
  os.exit(1)
end
local xmlText = f:read("*a")
f:close()

loadBuildFromXML(xmlText, "OracleBenchmark")
runCallback("OnFrame")

local out = build and build.calcsTab and build.calcsTab.mainOutput or {}
local offOut = out
if (out.TotalDPS == nil or out.TotalDPS == 0) and out.Minion and (out.Minion.TotalDPS or 0) > 0 then
  offOut = out.Minion
end

local function num(v)
  if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then
    return 0
  end
  return v
end

local offFields = {
  CombinedDPS = true,
  TotalDPS = true,
  AverageDamage = true,
  AverageHit = true,
  Speed = true,
  CritChance = true,
  CritMultiplier = true,
  HitChance = true,
  IgniteDPS = true,
  BleedDPS = true,
  TotalPoisonDPS = true,
  ImpaleDPS = true,
  SkillTriggerRate = true,
}

local fields = {
  "CombinedDPS",
  "TotalDPS",
  "FullDPS",
  "AverageDamage",
  "AverageHit",
  "Speed",
  "CritChance",
  "CritMultiplier",
  "HitChance",
  "ManaCost",
  "Life",
  "LifeUnreserved",
  "LifeRegen",
  "EnergyShield",
  "Ward",
  "Mana",
  "ManaUnreserved",
  "ManaRegen",
  "Spirit",
  "SpiritReserved",
  "SpiritUnreserved",
  "Armour",
  "PhysicalDamageReduction",
  "Evasion",
  "MeleeEvadeChance",
  "BlockChance",
  "SpellBlockChance",
  "SpellSuppressionChance",
  "FireResist",
  "FireResistOverCap",
  "FireResistMax",
  "ColdResist",
  "ColdResistOverCap",
  "ColdResistMax",
  "LightningResist",
  "LightningResistOverCap",
  "LightningResistMax",
  "ChaosResist",
  "ChaosResistOverCap",
  "ChaosResistMax",
  "Str",
  "Dex",
  "Int",
  "EffectiveMovementSpeedMod",
  "TotalEHP",
  "PhysicalMaximumHitTaken",
  "FireMaximumHitTaken",
  "ColdMaximumHitTaken",
  "LightningMaximumHitTaken",
  "IgniteDPS",
  "BleedDPS",
  "TotalPoisonDPS",
  "ImpaleDPS",
  "SkillTriggerRate",
  "PhysicalMin",
  "PhysicalMax",
  "FireMin",
  "FireMax",
  "ColdMin",
  "ColdMax",
  "LightningMin",
  "LightningMax",
  "ChaosMin",
  "ChaosMax",
}

local pairsOut = {}
-- MAIN omits per-type min/max outside the Calcs tab. Read the real CALCS
-- actor output rather than silently serializing those components as zero.
local componentEnv = build.calcsTab.calcsEnv
local componentActor = componentEnv and (offOut == out.Minion and componentEnv.minion or componentEnv.player)
local componentOutput = componentActor and componentActor.output or offOut
componentOutput = componentOutput.MainHand or componentOutput
for _, key in ipairs(fields) do
  local src = offFields[key] and offOut or out
  if key == 'PhysicalMin' or key == 'PhysicalMax' or key == 'LightningMin' or key == 'LightningMax'
    or key == 'ColdMin' or key == 'ColdMax' or key == 'FireMin' or key == 'FireMax'
    or key == 'ChaosMin' or key == 'ChaosMax' then src = componentOutput end
  local val = src[key]
  if key == 'TotalPoisonDPS' and (val == nil or val == 0) and src.PoisonDPS ~= nil then
    val = src.PoisonDPS
  end
  pairsOut[#pairsOut + 1] = string.format('"%s": %.6f', key, num(val))
end

-- Optional defence and attack probes are absent in older PoB versions.
for _, key in ipairs({ "Tribute", "EvadeChance", "DeflectionRating", "DeflectChance", "Accuracy", "EnergyShieldRegen", "EnergyShieldRecharge", "EnergyShieldRechargeDelay", "LifeRecharge", "LifeCost", "LifeRegenRecovery", "ManaRegenRecovery", "EnergyShieldRegenRecovery" }) do
  if out[key] ~= nil then
    pairsOut[#pairsOut + 1] = string.format('"%s": %.6f', key, num(out[key]))
  end
end
local attackOutput = out.MainHand or out
if out.Accuracy == nil and attackOutput.Accuracy ~= nil then
  pairsOut[#pairsOut + 1] = string.format('"Accuracy": %.6f', num(attackOutput.Accuracy))
end

-- Expose conversion fractions independently of hit mitigation and crit scaling.
-- PoB 1 keeps conversion/gain tables separate; PoB 2 stores the composed row.
local env = build.calcsTab.mainEnv
if arg[2] == "--localized" then
  for _, field in ipairs({"ProjectileCount", "AreaOfEffectMod"}) do
    if out[field] ~= nil then
      pairsOut[#pairsOut + 1] = string.format('"%s": %.6f', field, num(out[field]))
    end
  end
  pairsOut[#pairsOut + 1] = string.format('"DamageTaken": %.6f', num(env.enemy.modDB:Sum("INC", nil, "DamageTaken")))
end
local skill = env and env.player and env.player.mainSkill
if offOut == out.Minion and env.minion then skill = env.minion.mainSkill end
local row = skill and skill.conversionTable and skill.conversionTable.Physical
if row then
  local conversions = row.conversion or row
  for _, key in ipairs({ "Physical", "Lightning", "Cold", "Fire", "Chaos", "mult" }) do
    local value = key == "mult" and row.mult or conversions[key]
    if type(value) == "number" then
      pairsOut[#pairsOut + 1] = string.format('"KernelPhysicalTo%s": %.6f', key, num(value))
    end
  end
end

-- Stage data is opt-in so the scalar snapshot contract stays compatible.
if arg[2] == "--stages" and componentActor and componentActor.mainSkill then
  local stageSkill = componentActor.mainSkill
  local stageOutput = componentActor.output
  local breakdown = componentActor.breakdown or {}
  local skillData = stageSkill.skillData
  local cfg = stageSkill.weapon1Cfg or stageSkill.skillCfg
  local mods = stageSkill.skillModList
  local asm = 1 + (skillData.attackSpeedMultiplier or 0) / 100
  local function breakdownBase(lines)
    for _, line in ipairs(lines or {}) do
      local base = line:match("^([%d.]+) %^8%([Bb]ase")
      if base then return tonumber(base) end
      local first, second = line:match("^%(([%d.]+) %+ ([%d.]+)%) %^8%(base")
      if first then return tonumber(first) + tonumber(second) end
    end
  end
  local function numberFields(values)
    local fields = {}
    for key, value in pairs(values) do
      if type(value) == "number" then
        fields[#fields + 1] = string.format('"%s": %.8f', key, num(value))
      end
    end
    table.sort(fields)
    return "{" .. table.concat(fields, ", ") .. "}"
  end
  local speed = numberFields({
    base = breakdownBase(breakdown.Speed or (breakdown.MainHand and breakdown.MainHand.Speed)),
    inc = mods:Sum("INC", cfg, "Speed"),
    more = mods:More(cfg, "Speed"),
    actionSpeed = stageOutput.ActionSpeedMod or 1,
    skillAsm = asm,
    total = offOut.Speed,
  })
  local crit = numberFields({
    -- The hand-specific base in a dual-wield breakdown is not a combined base.
    base = not stageSkill.weapon2Cfg and
      breakdownBase(breakdown.CritChance or (breakdown.MainHand and breakdown.MainHand.CritChance)) or nil,
    inc = mods:Sum("INC", cfg, "CritChance"),
    sheet = stageOutput.PreEffectiveCritChance,
    effective = offOut.CritChance,
    multi = offOut.CritMultiplier and offOut.CritMultiplier * 100,
  })
  local hit = numberFields({
    accuracy = stageOutput.Accuracy or (stageOutput.MainHand and stageOutput.MainHand.Accuracy),
    hitChance = offOut.HitChance,
  })
  local supports = {}
  for _, applied in ipairs(stageSkill.effectList or {}) do
    if applied.grantedEffect.support then
      -- Granted-effect IDs use ASCII identifiers.
      supports[#supports + 1] = string.format('"%s"', applied.grantedEffect.id)
    end
  end
  table.sort(supports)
  pairsOut[#pairsOut + 1] = string.format('"stageBreakdown": {"speed": %s, "crit": %s, "hit": %s, "appliedSupports": [%s]}',
    speed, crit, hit, table.concat(supports, ", "))
end

-- Emit clean JSON bounded by markers so TS runner parses cleanly even if Lua logged warnings
origPrint("__ORACLE_JSON_START__")
origPrint("{" .. table.concat(pairsOut, ", ") .. "}")
origPrint("__ORACLE_JSON_END__")
