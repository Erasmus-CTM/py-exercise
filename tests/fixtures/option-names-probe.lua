-- Runs option-names.lua on the names in MATH_OPTION_KEYS (comma-separated) against the options.yml next to it:
-- one line "name|suggestion" for each name that is not listed, in a code block of the output.
local module = dofile(os.getenv('MATH_OPTION_NAMES'))
function Pandoc()
  local file = assert(io.open(os.getenv('MATH_OPTIONS_YML'), 'r'))
  local text = file:read('*a')
  file:close()
  local opts = {}
  for name in (os.getenv('MATH_OPTION_KEYS') or ''):gmatch('[^,]+') do opts[name] = 'x' end
  local lines = {}
  for _, option in ipairs(module.unknown(opts, text)) do lines[#lines + 1] = option.name .. '|' .. (option.suggestion or '') end
  local keys = {}
  for key in pairs(module.cellKeys(text)) do keys[#keys + 1] = key end
  table.sort(keys)
  lines[#lines + 1] = 'keys:' .. table.concat(keys, ',')
  return pandoc.Pandoc({pandoc.CodeBlock(table.concat(lines, '\n'))})
end
