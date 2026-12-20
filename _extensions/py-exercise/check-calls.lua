-- The check(...) calls in the tests of an exercise, read when the page is built.
--
-- A test case is check(value, expected), with an optional hint and tolerance: check(f(2), 4, "A hint", tol=1e-6).
-- A call that gives fewer than two values, a keyword that check() does not have, more than three values, or a
-- number as the third value (the place of the hint) fails on every page view; problems(tests) names each such call,
-- so that py-exercise.lua stops the render instead. No Python is needed: the text is split into Python's tokens
-- (names, numbers, strings, brackets; comments are skipped), and a call that cannot be read with certainty
-- (with *values, **values or a lambda among its values) is left alone. defines(code) tells whether code defines
-- its own top-level check (a function the learner writes, or a helper of the tests); binds(code) also whether code
-- uses the name check for something of its own anywhere (a parameter, a loop variable, `as check`), so that a
-- check(...) call there may not be py-exercise's check.
local M = {}

local KEYWORDS = {value = true, expected = true, hint = true, tol = true}
local OPERATORS = {"**=", "//=", ">>=", "<<=", "...", "**", "//", "==", "!=", "<=", ">=", ":=", "->", "+=", "-=", "*=",
  "/=", "%=", "&=", "|=", "^=", "@=", ">>", "<<"}
local OPEN, CLOSE = {["("] = true, ["["] = true, ["{"] = true}, {[")"] = true, ["]"] = true, ["}"] = true}

-- The index after the string literal whose opening quote is at i. A string that is not closed ends at its line's end
-- (a triple-quoted one at the end of the text); Python would not run such tests either.
local function skipString(text, i)
  local quote = text:sub(i, i)
  local triple = text:sub(i, i + 2) == quote:rep(3)
  local j = triple and i + 3 or i + 1
  while j <= #text do
    local c = text:sub(j, j)
    if c == "\\" then
      j = j + 2
    elseif triple then
      if text:sub(j, j + 2) == quote:rep(3) then return j + 3 end
      j = j + 1
    elseif c == quote then
      return j + 1
    elseif c == "\n" then
      return j
    else
      j = j + 1
    end
  end
  return #text + 1
end

-- Python's tokens of the text: {kind = "name" | "number" | "string" | "op", text, pos, first}; first: the token starts a line.
local function tokens(text)
  local list, i, n = {}, 1, #text
  local function add(kind, from, to)
    list[#list + 1] = {kind = kind, text = text:sub(from, to), pos = from, first = from == 1 or text:sub(from - 1, from - 1) == "\n"}
  end
  while i <= n do
    local c = text:sub(i, i)
    if c == "#" then
      i = (text:find("\n", i, true) or n) + 1
    elseif c:match("%s") or c == "\\" then
      i = i + 1
    elseif c == "'" or c == '"' then
      local j = skipString(text, i)
      add("string", i, j - 1)
      i = j
    elseif c:match("[%a_\128-\255]") then
      local j = i
      while j <= n and text:sub(j, j):match("[%w_\128-\255]") do j = j + 1 end
      local q = text:sub(j, j)
      if (q == "'" or q == '"') and text:sub(i, j - 1):lower():match("^[rbuf][rbf]?$") then
        local k = skipString(text, j)  -- a prefixed string such as r"..." or f'...'
        add("string", i, k - 1)
        i = k
      else
        add("name", i, j - 1)
        i = j
      end
    elseif c:match("%d") or (c == "." and text:sub(i + 1, i + 1):match("%d")) then
      local j = i
      local hex = text:sub(i, i + 1):lower() == "0x"
      while j <= n do
        local d = text:sub(j, j)
        if d:match("[%w_.]") then
          j = j + 1
          if not hex and d:match("[eE]") and text:sub(j, j):match("[%+%-]") then j = j + 1 end  -- 1e-6
        else
          break
        end
      end
      add("number", i, j - 1)
      i = j
    else
      local length = 1
      for _, op in ipairs(OPERATORS) do
        if text:sub(i, i + #op - 1) == op then length = #op; break end
      end
      add("op", i, i + length - 1)
      i = i + length
    end
  end
  return list
end

-- The text of the call from token first to token last on one line, cut after 120 characters: a call written over
-- several lines has its lines joined, and its comments are left out.
local function callText(text, list, first, last)
  local parts = {}
  for k = first, last do
    local t = list[k]
    if k > first then
      local before = list[k - 1]
      local gap = text:sub(before.pos + #before.text, t.pos - 1)
      if gap:find("[\n#]") then  -- a line break or a comment between the two tokens
        gap = (OPEN[before.text] or CLOSE[t.text]) and "" or " "
      end
      parts[#parts + 1] = gap
    end
    parts[#parts + 1] = t.kind == "string" and t.text:gsub("%s*\n%s*", " ") or t.text
  end
  local out = table.concat(parts)
  if #out > 120 then out = out:sub(1, 119) .. "\u{2026}" end
  return out
end

-- Whether the code defines a top-level name check: def check(...), class check, check = ..., or an import as check.
function M.defines(code)
  local list = tokens(code or "")
  for k, t in ipairs(list) do
    if t.kind == "name" and t.text == "check" then
      local before, after = list[k - 1], list[k + 1]
      if before and (before.text == "def" or before.text == "class") and (before.first or (list[k - 2] and list[k - 2].text == "async" and list[k - 2].first)) then
        return true
      end
      if t.first and after and (after.text == "=" or after.text == ":") then return true end
      if before and (before.text == "import" or before.text == "as") then
        for back = k - 1, 1, -1 do  -- on a top-level import line
          if list[back].first then
            if list[back].text == "import" or list[back].text == "from" then return true end
            break
          end
        end
      end
    end
  end
  return false
end

-- Whether token t starts a new line of code (a line break before it that a backslash does not continue).
local function newLine(code, before, t)
  local gap = code:sub(before.pos + #before.text, t.pos - 1)
  return gap:find("\n", 1, true) ~= nil and not gap:match("^[ \t]*\\")
end

-- Whether an = at the top level follows token k in its statement, before a : or ; (check, other = ... or [check] = ...).
local function assignedLater(code, list, k, depth)
  for j = k + 1, #list do
    local t = list[j]
    if depth == 0 and (t.text == ":" or t.text == ";" or newLine(code, list[j - 1], t)) then return false end
    if OPEN[t.text] then
      depth = depth + 1
    elseif CLOSE[t.text] then
      depth = depth - 1
    elseif depth == 0 and t.text == "=" then
      return true
    end
  end
  return false
end

local ASSIGN = {["="] = true, [":="] = true, ["+="] = true, ["-="] = true, ["*="] = true, ["/="] = true, ["//="] = true,
  ["%="] = true, ["**="] = true, ["@="] = true, ["&="] = true, ["|="] = true, ["^="] = true, [">>="] = true, ["<<="] = true}
local PARAMETER = {["("] = true, [","] = true, ["*"] = true, ["**"] = true, ["lambda"] = true}

-- Whether code uses the name check for something of its own anywhere, also inside a function or a loop: what defines
-- finds, def or class check, a parameter named check (of a def or a lambda), check as the variable of a for loop or
-- a comprehension, `as check` (with, except, import), global check, check = ... (also :=, += and the like), check
-- among several names that are given values (check, other = ... or [check] = ...), any name of an import statement
-- (import os, check) and any name of a case pattern.
function M.binds(code)
  if M.defines(code) then return true end
  code = code or ""
  local list = tokens(code)
  local depth, opened, loop, lambda, statement = 0, {}, nil, nil, nil
  for k, t in ipairs(list) do
    local before, after = list[k - 1], list[k + 1]
    if depth == 0 and (not before or before.text == ";" or newLine(code, before, t)) then
      statement = t.text  -- the first word of the statement the token belongs to
    end
    if t.text == "for" then
      loop = depth  -- its variables follow, until in
    elseif t.text == "in" and loop == depth then
      loop = nil
    elseif t.text == "lambda" then
      lambda = depth  -- its parameters follow, until :
    elseif t.text == ":" and lambda == depth then
      lambda = nil
    end
    if OPEN[t.text] then
      depth = depth + 1
      opened[depth] = t.text == "(" and before and list[k - 2] and list[k - 2].text == "def"  -- a def's parameters
    elseif CLOSE[t.text] then
      opened[depth] = nil
      depth = depth - 1
    elseif t.kind == "name" and t.text == "check" then
      local word = before and before.text
      if word == "def" or word == "class" or word == "as" or word == "import" or word == "global" or word == "nonlocal"
          or statement == "import" or statement == "from" or statement == "case"
          or (loop and depth >= loop) or (after and ASSIGN[after.text] and (depth == 0 or after.text == ":="))
          or (after and (after.text == "," or CLOSE[after.text]) and assignedLater(code, list, k, depth))
          or (PARAMETER[word] and (opened[depth] or lambda == depth)) then
        return true
      end
    end
  end
  return false
end

-- The values of the call whose "(" is token open (a list of token lists) and the index of its ")" token, or nil when the brackets do not close.
local function arguments(list, open)
  local values, current, depth = {}, {}, 0
  for k = open + 1, #list do
    local t = list[k]
    if depth == 0 and t.text == ")" then
      if #current > 0 then values[#values + 1] = current end
      return values, k
    elseif depth == 0 and t.text == "," then
      values[#values + 1] = current
      current = {}
    else
      if OPEN[t.text] then depth = depth + 1 elseif CLOSE[t.text] then depth = depth - 1 end
      current[#current + 1] = t
    end
  end
  return nil
end

local function problemsOfCall(values)
  local positional, keywords, unpacked, found = {}, {}, false, {}
  for _, value in ipairs(values) do
    local head, second = value[1], value[2]
    for _, t in ipairs(value) do
      if t.text == "lambda" then return {} end  -- its own commas are not read here
    end
    if not head then
      return {}  -- an empty value between commas: Python stops with a syntax error first
    elseif head.text == "*" or head.text == "**" then
      unpacked = true
    elseif head.kind == "name" and second and second.text == "=" then
      if not KEYWORDS[head.text] then
        found[#found + 1] = "check() has no keyword `" .. head.text .. "=` (its keywords are `hint=` and `tol=`)"
      end
      keywords[head.text] = true
    else
      positional[#positional + 1] = value
    end
  end
  if unpacked then return found end
  local count = #positional
  if not ((count >= 1 or keywords.value) and (count >= 2 or keywords.expected)) then
    found[#found + 1] = "check() needs the value and the expected value, for example check(f(2), 4)"
  end
  if count > 3 then
    found[#found + 1] = "check() takes at most three values: the value, the expected value and a hint; write a tolerance as tol=0.001"
  end
  local third = positional[3]
  if third and ((#third == 1 and third[1].kind == "number") or
      (#third == 2 and (third[1].text == "-" or third[1].text == "+") and third[2].kind == "number")) then
    local number = third[#third == 1 and 1 or 2].text
    if #third == 2 then number = third[1].text .. number end
    found[#found + 1] = "the third value of check() is the hint, a text in quotes; write a tolerance as tol=" .. number
  end
  return found
end

-- The calls of check(...) in the tests that cannot run: {call = the text of the call, problem = what is wrong}.
-- Nothing when the tests use the name check for something of their own (then a check(...) call may be theirs).
function M.problems(tests)
  tests = tests or ""
  if M.binds(tests) then return {} end
  local list, found = tokens(tests), {}
  for k, t in ipairs(list) do
    local before, after = list[k - 1], list[k + 1]
    if t.kind == "name" and t.text == "check" and after and after.text == "(" and
        not (before and (before.text == "." or before.text == "def" or before.text == "class")) then
      local values, close = arguments(list, k + 1)
      if values then
        for _, problem in ipairs(problemsOfCall(values)) do
          found[#found + 1] = {call = callText(tests, list, k, close), problem = problem}
        end
      end
    end
  end
  return found
end

return M
