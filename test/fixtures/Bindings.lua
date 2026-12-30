local count = 0 -- Total items
local function increment()
    count = count + 1
end
do
    local count = 10
    print(count)
end
increment()
local unused
return increment, count
