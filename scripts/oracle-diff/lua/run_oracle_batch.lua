-- Run from the upstream src directory. The manifest has one id<TAB>xmlPath per line.
-- --catalog emits the upstream metadata needed to construct valid probes.
local manifestPath, userPath = arg[1], arg[2]
assert(manifestPath and userPath, "Usage: run_oracle_batch.lua <manifest.tsv|--catalog> <scratch-user-dir>")
arg[1], arg[2] = nil, nil

local function read(path)
  local file = assert(io.open(path, "rb"))
  local contents = file:read("*a")
  file:close()
  return contents
end

-- Standard LuaJIT does not understand PoB's preprocessor header.
function loadfile(path)
  local file, err = io.open(path, "rb")
  if not file then return nil, err end
  local source = file:read("*a")
  file:close()
  return loadstring((source:gsub("^#@[^\r\n]*", "--")), "@" .. path)
end
function dofile(path)
  local chunk, err = loadfile(path)
  if not chunk then error(err) end
  if path == "_SimpleGraphic.def.lua" then
    chunk()
    -- Keep settings and build artifacts in scratch, with runtime paths intact.
    GetUserPath = function() return userPath end
    local loadModule = PLoadModule
    function PLoadModule(name, ...)
      local failure, main = loadModule(name, ...)
      if name == "Modules/Main" and main then
        local init = main.Init
        function main:Init(...)
          local devMode, installedMode = launch.devMode, launch.installedMode
          launch.devMode, launch.installedMode = false, true
          local ok, result = pcall(init, self, ...)
          launch.devMode, launch.installedMode = devMode, installedMode
          if not ok then error(result, 0) end
          return result
        end
      end
      return failure, main
    end
    return
  end
  return chunk()
end

local emit = print
print = function() end
dofile("HeadlessWrapper.lua")
assert(loadBuildFromXML, __mainObject__.promptMsg or "PoB startup failed")
-- Also used from run_passive_probe.lua. Resolve relative to this chunk.
local dir = assert(debug.getinfo(1, "S").source:match("^@(.*/)"))
assert(loadfile(dir .. "run_oracle.lua"))("--install-inflate")
local json = require("dkjson")

local function keys(flags)
  local result = {}
  for key, value in pairs(flags or {}) do
    if value then result[#result + 1] = key end
  end
  table.sort(result)
  return result
end

local function catalog()
  local result = { effects = {}, weapons = {} }
  local data = build.data
  for id, effect in pairs(data.skills) do
    local gem = data.gems[data.gemForSkill[effect]]
    local types = effect.skillTypes or {}
    local effectFlags = effect.baseFlags or {}
    local statSetFlags = effect.statSets and effect.statSets[1] and effect.statSets[1].baseFlags or {}
    result.effects[#result.effects + 1] = {
      skillId = id, name = effect.name, support = not not effect.support,
      gemId = gem and gem.gameId, variantId = gem and gem.variantId,
      level = gem and gem.naturalMaxLevel,
      weaponTypes = keys(effect.weaponTypes),
      dualWield = types[SkillType.DualWieldOnly] or nil,
      differentWeapons = types[SkillType.DualWieldRequiresDifferentTypes] or nil,
      shield = effectFlags.shieldAttack or statSetFlags.shieldAttack or nil,
      unarmed = effectFlags.unarmed or statSetFlags.unarmed or nil,
    }
  end
  table.sort(result.effects, function(left, right) return left.skillId < right.skillId end)
  for name, base in pairs(data.itemBases) do
    -- The matrix uses "Shield" to assign Weapon 2, including the PoE 2 subtypes.
    local shield = base.type == "Shield" or (base.tags and base.tags.shield)
    if base.weapon or shield or base.type == "Wand" or base.type == "Sceptre" then
      local info = data.weaponTypeInfo[base.type]
      result.weapons[#result.weapons + 1] = {
        name = base.name or name, type = shield and "Shield" or base.type, oneHand = info and info.oneHand or false,
        damage = base.weapon and (base.weapon.PhysicalMin or 0) + (base.weapon.PhysicalMax or 0) or 0,
        level = base.req and base.req.level or 1,
      }
    end
  end
  table.sort(result.weapons, function(left, right) return left.name < right.name end)
  return result
end

local offensive = {
  "Speed", "AverageDamage", "AverageHit", "TotalDPS", "CombinedDPS", "CritChance",
  "CritMultiplier", "HitChance", "IgniteDPS", "BleedDPS", "TotalPoisonDPS", "ImpaleDPS", "SkillTriggerRate",
}
local player = {
  "FullDPS", "ManaCost", "LifeCost", "Life", "LifeRegen", "EnergyShield", "Mana", "ManaUnreserved",
  "Spirit", "SpiritReserved", "SpiritUnreserved", "Armour", "Evasion", "Str", "Dex", "Int",
  "EffectiveMovementSpeedMod", "DeflectionRating", "DeflectChance", "ChaosResist", "FireResist", "BlockChance",
}
local function addFields(result, fields, source)
  for _, key in ipairs(fields) do
    local value = source[key]
    if type(value) == "number" then
      result[key] = (value == value and math.abs(value) ~= math.huge) and value or 0
    end
  end
end

local function scan(id, path)
  if GlobalCache and GlobalCache.cachedData and wipeGlobalCache then wipeGlobalCache() end
  loadBuildFromXML(read(path), id)
  runCallback("OnFrame")
  if __mainObject__.promptMsg then error(__mainObject__.promptMsg, 0) end
  local tab = assert(build.calcsTab, "No calculation tab")
  local output = assert(tab.mainOutput, "No calculation output")
  local skill = tab.mainEnv and tab.mainEnv.player.mainSkill
  local off = output
  -- An idle minion still owns its offence. Never substitute the player.
  if (output.TotalDPS or 0) == 0 and output.Minion then
    off = output.Minion
  end
  local result = { id = id, ok = true, supports = {}, minion = off ~= output }
  local loadout = build.itemsTab.activeItemSet
  result.weaponSet = loadout.weaponSet or (loadout.useSecondWeaponSet and 2 or 1)
  if off == output.Minion and tab.mainEnv.minion then
    local action = tab.mainEnv.minion.mainSkill
    result.action = action and action.activeEffect.grantedEffect.id
  end
  if id:find("From%%20Nothing") then
    result.remote = 0
    for _, node in ipairs({19003, 12166}) do
      if build.spec.allocNodes[node] then result.remote = result.remote + 1 end
    end
  end
  if skill then
    local effect = skill.activeEffect.grantedEffect
    result.skillId = effect.id
    result.statSet = skill.activeEffect.statSet and skill.activeEffect.statSet.index
    result.showAverage = not not (skill.skillData and skill.skillData.showAverage)
    result.skillName = effect.name
    result.triggerChance = skill.activeEffect.srcInstance and skill.activeEffect.srcInstance.triggerChance
    result.part = skill.skillPartName
    result.disabled = skill.disableReason
    for _, applied in ipairs(skill.effectList or {}) do
      if applied.grantedEffect.support then
        result.supports[#result.supports + 1] = applied.grantedEffect.id
      end
    end
  end
  -- Observer probes have their supported skill in a different socket group.
  -- Retain the link on that specific effect, never pool unrelated supports.
  for _, active in ipairs(tab.mainEnv.player.activeSkillList or {}) do
    if not active.disableReason and active.activeEffect and active.activeEffect.grantedEffect then
      for _, applied in ipairs(active.effectList or {}) do
        if applied.grantedEffect.support then
          result.links = result.links or {}
          result.links[#result.links + 1] = { skill = active.activeEffect.grantedEffect.id, support = applied.grantedEffect.id }
        end
      end
    end
  end
  addFields(result, offensive, off)
  -- Same fallback as PoB 2 CalcOffence's CombinedDPS and run_oracle.lua.
  if not result.TotalPoisonDPS and off.PoisonDPS then
    result.TotalPoisonDPS = off.PoisonDPS
  end
  addFields(result, player, output)
  -- Match run_oracle.lua's six-decimal snapshot rounding before JSON encoding.
  if id:match("^poe[12]_loc_") then
    for key, value in pairs(result) do
      if type(value) == "number" then result[key] = tonumber(string.format("%.6f", value)) end
    end
  end
  return result
end

emit("__ORACLE_BATCH_START__")
if manifestPath == "--catalog" then
  emit(json.encode(catalog()))
else
  for line in io.lines(manifestPath) do
    local id, path = line:match("^([^\t]+)\t(.+)$")
    if not id then
      emit(json.encode({ id = line, ok = false, error = "Malformed manifest entry" }))
    else
      local ok, result = pcall(scan, id, path)
      if not ok then
        -- A failed Init can leave the build too incomplete for Shutdown.
        -- Replace just that mode. The wrapper and shared data stay loaded.
        local main = __mainObject__.main
        main.mode, main.newMode = nil, nil
        build = LoadModule("Modules/Build")
        main.modes.BUILD = build
        __mainObject__.promptMsg = nil
        result = { id = id, ok = false, error = tostring(result) }
      end
      emit(json.encode(result))
    end
  end
end
emit("__ORACLE_BATCH_END__")
