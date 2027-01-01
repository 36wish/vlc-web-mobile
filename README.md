# VLC web remote

A modern rewrite of VLC's web interface for phone, tablet and desktop.

## Screenshots

Light or dark follows your device's setting.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/desktop-dark.png">
  <img src="docs/screenshots/desktop-light.png" alt="Desktop: player, files and queue side by side">
</picture>

| Playing | Queue | Files | Equalizer |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/phone-playing.png" width="200" alt="Phone: now playing"> | <img src="docs/screenshots/phone-queue.png" width="200" alt="Phone: queue"> | <img src="docs/screenshots/phone-files.png" width="200" alt="Phone: browsing files"> | <img src="docs/screenshots/phone-equalizer.png" width="200" alt="Phone: equalizer"> |



## Install as a plugin

One file, no admin rights, and VLC's own files stay as they are. Needs VLC 3.

1. Download [`vlc-web-remote.lua`](https://github.com/36wish/vlc-web-mobile/releases/latest/download/vlc-web-remote.lua) from the latest release.
2. Put it in VLC's extensions folder. Create the folder if it isn't there.
   - **Windows:** `%APPDATA%\vlc\lua\extensions`
   - **macOS:** `~/Library/Application Support/org.videolan.vlc/lua/extensions`
   - **Linux:** `~/.local/share/vlc/lua/extensions`
3. Open VLC and choose **View -> Web remote** (on Mac, **VLC -> Extensions -> Web remote**).
4. Choose a password and press **Install**.
5. Quit VLC, open it again, and go to `http://localhost:8080`. Leave the user name empty.

To update, replace the file and press **Install** again. **Remove** deletes the web files and turns the web interface off.

Tested with VLC 3.0.20 on Linux. Not yet tested on Windows or macOS.

## 🔧 Installing by hand (For Normies)
*Note: Make sure your VLC is closed and not running before replacing these files!*

1. Find where your system's VLC is installed, and locate the `lua/http` folder.
   - **MacOS:** `/Applications/VLC.app/Contents/MacOS/share/lua/http/` (Right click VLC -> Show Package Contents to dig into it)
   - **Windows:** `C:\Program Files\VideoLAN\VLC\lua\http`
   - **Linux:** `/usr/share/vlc/lua/http/`
2. **IMPORTANT**: Make a backup of the original `http` folder. Move or rename the exiting directory to `old_http`. 
3. Download/clone this repository and copy all the files into the empty `http` directory! Let the `index.html` file exist at the root of `http/`.
4. Open VLC Media Player.
5. In the top toolbar navigate to **Tools -> Preferences** (or **VLC -> Preferences** on Mac).
6. At the bottom left, under **Show settings**, click **"All"**.
7. In the left panel, scroll down to **Interface -> Main interfaces** and check the box that says **"Web"**.
8. Expand the **Main interfaces** section by clicking the tiny plus/arrow icon, click on **Lua**, and under "Lua HTTP", set a simple password (e.g., `vlc`).
9. Close settings and restart VLC! If your computer asks, allow VLC on private networks.
10. Open up your browser and enter `http://localhost:8080` to blast off into your brand new interface! (When prompted for a password, log in using the one you set in step 8!)


## Use

With both devices on the same Wi-Fi, open `http://<computer's IP address>:8080` on the phone. Leave the user name empty and enter the password.

## Try it without installing

```powershell
& "C:\Program Files (x86)\VideoLAN\VLC\vlc.exe" --extraintf http --http-src "$PWD" --http-password test
```



## Desktop extras

- Three columns: player, files or streams, and the queue.
- Keyboard: space, arrow keys, `P`, `N`, `M`, `F`. Press `?` for the list.
- **Watch here** plays the current video in the browser (up to 720p) on port 8081. VLC pauses on the computer and picks up where
  you stopped. The stream has a random address but no password.
- **Streams** replaces the old stream manager, batch commands and VLM page.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `css/app.css`, `js/app.js`, `js/streams.js` | The whole interface. No libraries, no internet needed. |
| `manifest.json`, `sw.js`, `images/app-icon-*.png` | Make it installable and able to open while VLC is off. |
| `login.html` | Makes the browser ask for the password again when VLC wants it. |
| `requests/tracks.json` | Lists audio tracks, subtitles and chapters, and which are selected. |
| `vlm_export.html` | Fixed: VLC's own version stops with an error. |
| `mobile*.html`, `view.html`, `vlm.html` | Redirects for old bookmarks. |
| `dist/vlc-web-remote.lua` | The plugin, with all the files above inside. After changing any of them, run `python3 plugin/build.py`. |
| `plugin/` | The plugin's own code and its build script. |

VLC reads the file list when it starts, so restart it after adding a file. It serves `index.html` only as `/`, so link to `./`.

## Make a release

On GitHub, open **Actions -> Release plugin -> Run workflow** and enter a version such as `v1.0.0`. It builds the plugin and adds the file to a new release. Pushing a tag such as `v1.0.0` does the same.

## Known VLC limits

- Cover art does not load when the artist or album name has accented or other non-English letters (seen on Windows).
- The equalizer can only be changed while something is playing.
- "Watch here" may not play on iPhone and iPad: Safari is strict about how video is served.


## Thanks

Installation instructions from [jvarn](https://github.com/jvarn/vlc-web-modern/tree/main)
