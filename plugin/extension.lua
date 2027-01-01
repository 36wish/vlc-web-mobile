-- VLC web remote: installs the web interface and turns it on.
-- plugin/build.py adds the web files and writes dist/vlc-web-remote.lua. Edit this file, not that one.
-- License: GPL-2.0-or-later, like the VLC files it is based on.

local BUILD = "@BUILD@"
local FOLDERS = { --@FOLDERS@
}
local FILES = { --@FILES@
}

local MARKER = "web-remote-build.txt" -- tells our copy from someone else's files
local dlg, password_box, message
local replace_confirmed = false

function descriptor()
    return {
        title = "Web remote",
        version = BUILD,
        author = "36wish",
        url = "https://github.com/36wish/vlc-web-mobile",
        shortdesc = "Web remote",
        description = "Control VLC from a phone, tablet or browser. Installs the web interface and turns it on.",
        capabilities = {},
    }
end

local function web_folder()
    return vlc.config.userdatadir() .. "/lua/http"
end

local function read(path)
    local file = vlc.io.open(path, "rb")
    if not file then return nil end
    local text = file:read("*a")
    file:close()
    return text or ""
end

local function make_folder(path)
    vlc.io.mkdir(path, "0755") -- fails harmlessly when it exists; writing the files finds real problems
end

local function write(path, data)
    local file = vlc.io.open(path, "wb")
    if not file then return false end
    file:write(data)
    file:close()
    return read(path) == data
end

-- The extra interfaces VLC starts, a list such as "http:telnet", with or without the web one
local function set_web_interface(on)
    local names = {}
    for name in string.gmatch(vlc.config.get("extraintf") or "", "[^:,]+") do
        if name ~= "http" and name ~= "luahttp" then names[#names + 1] = name end
    end
    if on then names[#names + 1] = "http" end
    vlc.config.set("extraintf", table.concat(names, ":"))
end

local function say(text)
    message:set_text(text)
    dlg:update()
end

local function status_text()
    local root = web_folder()
    local build = read(root .. "/" .. MARKER)
    if build == BUILD then return "Installed." end
    if build then return "An update is ready. Press Install." end
    if read(root .. "/index.html") then return "Another web interface is installed in:<br>" .. root end
    return "Choose a password, then press Install."
end

function install()
    local password = password_box:get_text()
    if not password or password == "" then
        return say("Enter a password first. VLC keeps the web interface locked without one.")
    end
    local root = web_folder()
    if not replace_confirmed and read(root .. "/index.html") and not read(root .. "/" .. MARKER) then
        replace_confirmed = true
        return say("This replaces the web interface in:<br>" .. root .. "<br>Press Install again to go ahead.")
    end

    make_folder(vlc.config.userdatadir())
    make_folder(vlc.config.userdatadir() .. "/lua")
    make_folder(root)
    for _, folder in ipairs(FOLDERS) do make_folder(root .. "/" .. folder) end
    for _, file in ipairs(FILES) do
        if not write(root .. "/" .. file[1], file[2]) then
            return say("Could not write this file:<br>" .. root .. "/" .. file[1])
        end
    end
    if not write(root .. "/" .. MARKER, BUILD) then return say("Could not write to:<br>" .. root) end

    vlc.config.set("http-password", password)
    set_web_interface(true)
    local port = vlc.config.get("http-port") or 8080
    say("Installed. <b>Quit VLC and open it again</b>, then go to:<br>http://localhost:" .. port
        .. "<br>On a phone, use this computer's IP address instead of localhost."
        .. "<br>Leave the user name empty.")
end

function remove()
    local root = web_folder()
    if not read(root .. "/" .. MARKER) then return say("Nothing to remove: this plugin has not installed anything.") end
    for _, file in ipairs(FILES) do vlc.io.unlink(root .. "/" .. file[1]) end
    vlc.io.unlink(root .. "/" .. MARKER)
    for i = #FOLDERS, 1, -1 do os.remove(root .. "/" .. FOLDERS[i]) end
    -- VLC would use even an empty folder in place of its own web interface, so it can't stay under this name
    local gone = os.remove(root) or os.rename(root, root .. "-removed-" .. os.time())
    set_web_interface(false)
    if gone then
        say("Removed, and the web interface is off. Quit VLC and open it again.")
    else
        say("Removed, and the web interface is off. Please also delete this folder:<br>" .. root)
    end
end

function activate()
    if not (vlc.io and vlc.io.mkdir) then
        dlg = vlc.dialog("Web remote")
        dlg:add_label("This plugin needs VLC 3.0 or newer.", 1, 1, 1, 1)
        return
    end
    replace_confirmed = false
    dlg = vlc.dialog("Web remote")
    dlg:add_label("Password for the web remote:", 1, 1, 1, 1)
    password_box = dlg:add_password(vlc.config.get("http-password") or "", 2, 1, 2, 1)
    dlg:add_button("Install", install, 2, 2, 1, 1)
    dlg:add_button("Remove", remove, 3, 2, 1, 1)
    message = dlg:add_label(status_text(), 1, 3, 3, 1)
    dlg:show()
end

function deactivate()
    if dlg then dlg:delete() end
    dlg = nil
end

function close()
    vlc.deactivate()
end

function meta_changed() end
