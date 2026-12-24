-- Documentation-only source panels, emitted before the exercise filters.
local policyFiles = {}
local summary, jsxSummary = 'Show source and policy YAML', 'Show JSXGraph source and policy YAML'
local function escape(text)
  return text:gsub('&','&amp;'):gsub('<','&lt;'):gsub('>','&gt;'):gsub('"','&quot;')
end
local function panel(source, title)
  local pieces = {'<div class="example-author-notes ai-feedback-ignore"><details class="math-example-source"><summary>'..title..'</summary><pre><code class="language-markdown">'..escape(source)..'</code></pre>'}
  for _, file in ipairs(policyFiles) do
    table.insert(pieces, '<p><strong>Policy YAML: '..escape(file.name)..'</strong></p><pre><code class="language-yaml">'..escape(file.content)..'</code></pre>')
  end
  table.insert(pieces, '</details></div>')
  return pandoc.RawBlock('html',table.concat(pieces,'\n'))
end
local function meta(m)
  policyFiles = {}
  local lang=pandoc.utils.stringify(m.lang or 'en'):lower():match('^(%a+)')
  if lang=='nb' or lang=='no' then summary,jsxSummary='Vis kildekode og policy-YAML','Vis JSXGraph-kildekode og policy-YAML'
  elseif lang=='de' then summary,jsxSummary='Quellcode und Policy-YAML anzeigen','JSXGraph-Quellcode und Policy-YAML anzeigen'
  else summary,jsxSummary='Show source and policy YAML','Show JSXGraph source and policy YAML' end
  local cfg=m['ai-feedback'] or {}
  for _, key in ipairs({'policy-files','page-policy-files'}) do
    local files=cfg[key]
    if files then
      if pandoc.utils.type(files)~='List' then files={files} end
      for _, name in ipairs(files) do
        name=pandoc.utils.stringify(name)
        local base=quarto.project.directory or pandoc.path.directory(quarto.doc.input_file)
        local path=pandoc.path.is_absolute(name) and name or pandoc.path.join({base,name})
        local f=assert(io.open(path,'r'),'Cannot read example policy source: '..path)
        table.insert(policyFiles,{name=name,content=f:read('*a')});f:close()
      end
    end
  end
end
-- The opening of a dot-form block as the author wrote it: id, classes and attributes of the fence line, so that what the panel
-- shows is what can be copied. A value is written key="value" with its backslashes and quotes escaped, as Pandoc reads it back.
-- The older form `{math-exercise}` has no attributes.
local function fenceOpening(el)
  local args={}
  if el.identifier~='' then table.insert(args,'#'..el.identifier) end
  for _,class in ipairs(el.classes) do table.insert(args,'.'..class) end
  for key,value in pairs(el.attributes) do table.insert(args,key..'="'..tostring(value):gsub('\\','\\\\'):gsub('"','\\"')..'"') end
  return '{'..table.concat(args,' ')..'}'
end
local function code(el)
  if not quarto.doc.is_format('html:js') then return end
  local opening
  -- The panel shows the opening the author wrote: `{.math-exercise}` / `{.py-exercise}` (dot form, with whatever else is on the fence
  -- line) or the older `{math-exercise}`. Only the exercises have a dot form; `{pyodide-python}` stays as the pyodide extension spells it.
  for _, name in ipairs({'math-exercise','py-exercise','pyodide-python'}) do
    if el.classes:includes('{'..name..'}') then opening='{'..name..'}'
    elseif el.classes:includes(name) then opening=name=='pyodide-python' and '{'..name..'}' or fenceOpening(el) end
  end
  local jsx=el.classes:includes('jsxgraph')
  if jsx then
    local args={'.jsxgraph'}
    for _,class in ipairs(el.classes) do if class~='jsxgraph' then table.insert(args,'.'..class) end end
    if el.identifier~='' then table.insert(args,'#'..el.identifier) end
    for key,value in pairs(el.attributes) do table.insert(args,key..'="'..tostring(value):gsub('\\','\\\\'):gsub('"','\\"')..'"') end
    opening='{'..table.concat(args,' ')..'}'
  end
  if not opening then return end
  return {el,panel('```'..opening..'\n'..el.text..'\n```',jsx and jsxSummary or summary)}
end
local function div(el)
  if not quarto.doc.is_format('html:js') or not el.classes:includes('ai-feedback') then return end
  local source=pandoc.write(pandoc.Pandoc({el}),'markdown',{wrap_text='none'})
  return {el,panel(source,summary)}
end
return {{Meta=meta},{CodeBlock=code,Div=div}}
