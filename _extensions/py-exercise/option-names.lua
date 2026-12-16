-- The `#|` options of an exercise that options.yml lists, and a check of the options an exercise sets.
--
-- options.yml is the one list of options (tests/test_options.py compares it with the code). An option
-- that is not in it is a misspelling or an option that does not exist, and an exercise that sets it
-- would be graded without it: `#| tolerence: 0.01` leaves the tolerance off. unknown(opts) names such
-- options; py-exercise.lua reports each one as a Quarto warning, which `ctm-assessment: strict: true`
-- turns into a stop.
local M = {}

-- Set or read by the code itself and never written by an author: none at present.
local INTERNAL = {}

-- The keys of the entries with `where: cell`. An entry is `- key: name` followed by its `where:` line.
function M.cellKeys(text)
  local keys, key = {}, nil
  for line in (text .. "\n"):gmatch("([^\r\n]*)\n") do
    local name = line:match("^%s*%-%s*key:%s*([%w%-]+)%s*$")
    if name then key = name end
    local where = line:match("^%s+where:%s*(%a+)")
    if where and key then
      if where == "cell" then keys[key] = true end
      key = nil
    end
  end
  return keys
end

local function distance(a, b)
  local previous = {}
  for j = 0, #b do previous[j] = j end
  for i = 1, #a do
    local row = {[0] = i}
    for j = 1, #b do
      local cost = a:sub(i, i) == b:sub(j, j) and 0 or 1
      row[j] = math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost)
    end
    previous = row
  end
  return previous[#b]
end

-- The listed option closest to a name, when it is at most two edits away (and at most half the name's length).
function M.closest(name, keys)
  local best, bestDistance
  for key in pairs(keys) do
    local d = distance(name, key)
    if not bestDistance or d < bestDistance or (d == bestDistance and key < best) then best, bestDistance = key, d end
  end
  if best and bestDistance <= 2 and bestDistance * 2 <= #name then return best end
  return nil
end

-- The names in opts that options.yml does not list, sorted, each with its closest listed option (or nil).
-- `text` is the content of options.yml.
function M.unknown(opts, text)
  local keys = M.cellKeys(text)
  if next(keys) == nil then return {} end -- options.yml unreadable: say nothing rather than everything
  local names = {}
  for name in pairs(opts) do
    if not keys[name] and not INTERNAL[name] then names[#names + 1] = name end
  end
  table.sort(names)
  local found = {}
  for _, name in ipairs(names) do found[#found + 1] = {name = name, suggestion = M.closest(name, keys)} end
  return found
end

return M
