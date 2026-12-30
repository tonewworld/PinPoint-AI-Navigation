local View = {}
function View:render() end
function View:close() end
function View:show() self:refreshLabel() end
--[[
Refresh the label.
]]
function View:refreshLabel() end
return View
