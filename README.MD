# Tab Suspender  
Suspend inactive Chrome tabs automatically to save memory and improve performance.

## Overview
**Tab Suspender** is a lightweight, privacy-friendly Chrome extension that automatically discards inactive tabs after a configurable idle time.  
It uses only native Chrome APIs, stores everything locally, and never sends data anywhere.

## Features
- Suspend inactive tabs after a configurable duration  
- Ignore pinned tabs  
- Ignore tabs playing audio  
- Local-only storage  
- Zero external services or analytics  
- Chrome Manifest V3 compliant  
- Fully open-source

## Installation (Developer Mode)
1. Clone or download this repository.  
2. Open `chrome://extensions`  
3. Enable **Developer mode**  
4. Click **Load unpacked**  
5. Select the project folder  

## Configuration
You can configure:  
- Inactivity duration  
- Check interval  
- Ignore pinned tabs  
- Ignore audible tabs  

All settings are stored locally.

## Testing
1. Set inactivity to 1 minute  
2. Open many tabs  
3. Wait  
4. Check `chrome://discards`  
Suspended tabs will show `discarded = true`.

## Permissions
| Permission | Reason                              |
|------------|-------------------------------------|
| tabs       | Query & discard inactive tabs       |
| storage    | Save settings & activity timestamps |
| alarms     | Periodic execution                  |

## Privacy
- No data collection  
- No remote servers  
- No analytics  
- Everything stays on your machine  

## License
MIT License — see `LICENSE` for full text.
