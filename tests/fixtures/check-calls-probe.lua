-- Runs check-calls.lua (PY_CHECK_CALLS) on each text of the JSON list in the file PY_CHECK_CASES and writes, in a code
-- block of the output, a JSON list with {problems = [{call, problem}], defines = true/false, binds = true/false} for each text.
local module = dofile(os.getenv('PY_CHECK_CALLS'))
function Pandoc()
  local file = assert(io.open(os.getenv('PY_CHECK_CASES'), 'r'))
  local cases = pandoc.json.decode(file:read('*a'))
  file:close()
  local out = {}
  for i, text in ipairs(cases) do
    out[i] = {problems = module.problems(text), defines = module.defines(text), binds = module.binds(text)}
  end
  return pandoc.Pandoc({pandoc.CodeBlock(pandoc.json.encode(out))})
end
