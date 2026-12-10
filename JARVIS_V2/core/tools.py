"""Gemini Live function declarations (tool schema) for JARVIS."""

TOOL_DECLARATIONS = [
    {
        "name": "open_app",
        "description": (
            "Opens an application on the Windows computer (e.g. Spotify, WhatsApp, Notepad). "
            "Use when the user asks to open, launch, or start an app or program. "
            "NOT for researching, reading or summarising websites — use research / read_webpage for that. "
            "Only open a website with this tool if the user explicitly asks to open it in their browser. "
            "Always call this tool — never just say you opened it."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "app_name": {
                    "type": "STRING",
                    "description": "Exact name of the application (e.g. 'WhatsApp', 'Chrome', 'Spotify')"
                }
            },
            "required": ["app_name"]
        }
    },
    {
        "name": "research",
        "description": (
            "In-app web research. Use for ANY question that needs current or external information: news, "
            "'latest/recent' developments, comparisons, prices, facts about people/companies/products, "
            "weather, statistics, 'look up', 'search for', 'find out'. Runs real web search on the backend, "
            "reads the top pages, and writes a cited report on the J.A.R.V.I.S. research panel — no browser opens. "
            "Do NOT use for simple maths, chit-chat or things you already know with certainty. "
            "After calling: say ONE short line, then stay silent until a [SYSTEM EVENT] brings the findings."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "query": {"type": "STRING", "description": "The full research question in English, with any constraints the user gave"},
                "depth": {"type": "STRING", "description": "quick (1-3 pages) | standard (default) | deep (more queries and pages)"}
            },
            "required": ["query"]
        }
    },
    {
        "name": "read_webpage",
        "description": (
            "Reads ONE web page inside the dashboard (safe backend fetch) and summarises it or answers a question "
            "about it, with citations. Use when the user gives a URL/site and asks to summarise, read, explain or "
            "extract from it. Does NOT open the browser. Say one short line, then wait for the [SYSTEM EVENT]."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "url":      {"type": "STRING", "description": "Full http(s) URL of the page"},
                "question": {"type": "STRING", "description": "What to do with it, e.g. 'Summarise the key points'"}
            },
            "required": ["url"]
        }
    },
    {
        "name": "research_control",
        "description": "Controls the in-app research panel: cancel the running research, show the panel, save the current report, or list history.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action": {"type": "STRING", "description": "cancel | show | save | history"}
            },
            "required": ["action"]
        }
    },
    {
        "name": "web_search",
        "description": ("Alias of `research`: searches the web IN-APP (results, sources and the cited answer appear "
                        "on the J.A.R.V.I.S. research panel; no browser is opened). Prefer `research`."),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "query":  {"type": "STRING", "description": "Search query"},
                "mode":   {"type": "STRING", "description": "search (default) or compare"},
                "items":  {"type": "ARRAY", "items": {"type": "STRING"}, "description": "Items to compare"},
                "aspect": {"type": "STRING", "description": "price | specs | reviews"}
            },
            "required": ["query"]
        }
    },
    {
        "name": "weather_report",
        "description": ("Weather forecast for a city. Answered IN-APP via the research engine (no browser tab). "
                        "Only opens a browser page if the user explicitly asks to see it in the browser."),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "city": {"type": "STRING", "description": "City name"}
            },
            "required": ["city"]
        }
    },
    {
        "name": "send_message",
        "description": (
            "Sends a text message via WhatsApp, Telegram, SMS, or other messaging platform. "
            "Use platform 'sms' when the user says text/SMS or gives a phone number — SMS works "
            "hands-free in the background; WhatsApp drives the desktop app. "
            "Recipients may be contact names (the contact book resolves them) or literal numbers."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "receiver":     {"type": "STRING", "description": "Recipient contact name or phone number"},
                "message_text": {"type": "STRING", "description": "The message to send"},
                "platform":     {"type": "STRING", "description": "Platform: WhatsApp, Telegram, SMS, etc."},
                "receiver_phone": {"type": "STRING", "description": "E.164 phone number for SMS (e.g. '+919876543210'); optional"}
            },
            "required": ["receiver", "message_text", "platform"]
        }
    },
    {
        "name": "reminder",
        "description": "Sets a timed reminder using Windows Task Scheduler.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "date":    {"type": "STRING", "description": "Date in YYYY-MM-DD format"},
                "time":    {"type": "STRING", "description": "Time in HH:MM format (24h)"},
                "message": {"type": "STRING", "description": "Reminder message text"}
            },
            "required": ["date", "time", "message"]
        }
    },
    {
        "name": "youtube_video",
        "description": (
            "Controls YouTube. Use for: playing videos, summarizing a video's content, "
            "getting video info, or showing trending videos."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action": {"type": "STRING", "description": "play | summarize | get_info | trending (default: play)"},
                "query":  {"type": "STRING", "description": "Search query for play action"},
                "save":   {"type": "BOOLEAN", "description": "Save summary to Notepad (summarize only)"},
                "region": {"type": "STRING", "description": "Country code for trending e.g. TR, US"},
                "url":    {"type": "STRING", "description": "Video URL for get_info action"},
            },
            "required": []
        }
    },
    {
        "name": "screen_process",
        "description": (
            "Captures and analyzes the screen or webcam image. "
            "MUST be called when user asks what is on screen, what you see, "
            "analyze my screen, look at camera, etc. "
            "You have NO visual ability without this tool. "
            "It returns a short description of the image — use it to answer the user out loud."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "angle": {"type": "STRING", "description": "'screen' to capture display, 'camera' for webcam. Default: 'screen'"},
                "text":  {"type": "STRING", "description": "The question or instruction about the captured image"}
            },
            "required": ["text"]
        }
    },
    {
        "name": "computer_settings",
        "description": (
            "Controls the computer: volume, brightness, window management, keyboard shortcuts, "
            "typing text on screen, closing apps, fullscreen, dark mode, WiFi, restart, shutdown, "
            "scrolling, tab management, zoom, screenshots, lock screen, refresh/reload page. "
            "Use for ANY single computer control command. NEVER route to agent_task."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action":      {"type": "STRING", "description": "The action to perform"},
                "description": {"type": "STRING", "description": "Natural language description of what to do"},
                "value":       {"type": "STRING", "description": "Optional value: volume level, text to type, etc."}
            },
            "required": []
        }
    },
    {
        "name": "browser_control",
        "description": (
            "Drives the user's EXTERNAL web browser. Use ONLY when the user explicitly asks to open/visit a site in "
            "their browser, or to interact with a page (click, type, fill a form, log in, scroll, press keys). "
            "NEVER use it to search, research, look something up, read or summarise a page — use `research` or "
            "`read_webpage`, which work inside the dashboard."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action":      {"type": "STRING", "description": "go_to | search | click | type | scroll | fill_form | smart_click | smart_type | get_text | press | close"},
                "url":         {"type": "STRING", "description": "URL for go_to action"},
                "query":       {"type": "STRING", "description": "Search query for search action"},
                "selector":    {"type": "STRING", "description": "CSS selector for click/type"},
                "text":        {"type": "STRING", "description": "Text to click or type"},
                "description": {"type": "STRING", "description": "Element description for smart_click/smart_type"},
                "direction":   {"type": "STRING", "description": "up or down for scroll"},
                "key":         {"type": "STRING", "description": "Key name for press action"},
                "incognito":   {"type": "BOOLEAN", "description": "Open in private/incognito mode"},
            },
            "required": ["action"]
        }
    },
    {
        "name": "file_controller",
        "description": "Manages files and folders: list, create, delete, move, copy, rename, read, write, find, disk usage.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action":      {"type": "STRING", "description": "list | create_file | create_folder | delete | move | copy | rename | read | write | find | largest | disk_usage | organize_desktop | info"},
                "path":        {"type": "STRING", "description": "File/folder path or shortcut: desktop, downloads, documents, home"},
                "destination": {"type": "STRING", "description": "Destination path for move/copy"},
                "new_name":    {"type": "STRING", "description": "New name for rename"},
                "content":     {"type": "STRING", "description": "Content for create_file/write"},
                "name":        {"type": "STRING", "description": "File name to search for"},
                "extension":   {"type": "STRING", "description": "File extension to search (e.g. .pdf)"},
                "count":       {"type": "INTEGER", "description": "Number of results for largest"},
            },
            "required": ["action"]
        }
    },
    {
        "name": "desktop_control",
        "description": "Controls the desktop: wallpaper, organize, clean, list, stats.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action": {"type": "STRING", "description": "wallpaper | wallpaper_url | organize | clean | list | stats | task"},
                "path":   {"type": "STRING", "description": "Image path for wallpaper"},
                "url":    {"type": "STRING", "description": "Image URL for wallpaper_url"},
                "mode":   {"type": "STRING", "description": "by_type or by_date for organize"},
                "task":   {"type": "STRING", "description": "Natural language desktop task"},
            },
            "required": ["action"]
        }
    },
    {
        "name": "code_helper",
        "description": "Writes, edits, explains, runs, or builds code files.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action":      {"type": "STRING", "description": "write | edit | explain | run | build | auto (default: auto)"},
                "description": {"type": "STRING", "description": "What the code should do or what change to make"},
                "language":    {"type": "STRING", "description": "Programming language (default: python)"},
                "output_path": {"type": "STRING", "description": "Where to save the file"},
                "file_path":   {"type": "STRING", "description": "Path to existing file for edit/explain/run/build"},
                "code":        {"type": "STRING", "description": "Raw code string for explain"},
                "args":        {"type": "STRING", "description": "CLI arguments for run/build"},
                "timeout":     {"type": "INTEGER", "description": "Execution timeout in seconds (default: 30)"},
            },
            "required": ["action"]
        }
    },
    {
        "name": "dev_agent",
        "description": "Builds complete multi-file projects from scratch: plans, writes files, installs deps, opens VSCode, runs and fixes errors.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "description":  {"type": "STRING", "description": "What the project should do"},
                "language":     {"type": "STRING", "description": "Programming language (default: python)"},
                "project_name": {"type": "STRING", "description": "Optional project folder name"},
                "timeout":      {"type": "INTEGER", "description": "Run timeout in seconds (default: 30)"},
            },
            "required": ["description"]
        }
    },
    {
        "name": "agent_task",
        "description": (
            "Executes complex multi-step tasks requiring multiple different tools. "
            "Examples: 'research X and save to file', 'find and organize files'. "
            "DO NOT use for single commands. NEVER use for Steam/Epic — use game_updater."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "goal":     {"type": "STRING", "description": "Complete description of what to accomplish"},
                "priority": {"type": "STRING", "description": "low | normal | high (default: normal)"}
            },
            "required": ["goal"]
        }
    },
    {
        "name": "computer_control",
        "description": "Direct computer control: type, click, hotkeys, scroll, move mouse, screenshots, find elements on screen.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action":      {"type": "STRING", "description": "type | smart_type | click | double_click | right_click | hotkey | press | scroll | move | copy | paste | screenshot | wait | clear_field | focus_window | screen_find | screen_click | random_data | user_data"},
                "text":        {"type": "STRING", "description": "Text to type or paste"},
                "x":           {"type": "INTEGER", "description": "X coordinate"},
                "y":           {"type": "INTEGER", "description": "Y coordinate"},
                "keys":        {"type": "STRING", "description": "Key combination e.g. 'ctrl+c'"},
                "key":         {"type": "STRING", "description": "Single key e.g. 'enter'"},
                "direction":   {"type": "STRING", "description": "up | down | left | right"},
                "amount":      {"type": "INTEGER", "description": "Scroll amount (default: 3)"},
                "seconds":     {"type": "NUMBER",  "description": "Seconds to wait"},
                "title":       {"type": "STRING",  "description": "Window title for focus_window"},
                "description": {"type": "STRING",  "description": "Element description for screen_find/screen_click"},
                "type":        {"type": "STRING",  "description": "Data type for random_data"},
                "field":       {"type": "STRING",  "description": "Field for user_data: name|email|city"},
                "clear_first": {"type": "BOOLEAN", "description": "Clear field before typing (default: true)"},
                "path":        {"type": "STRING",  "description": "Save path for screenshot"},
            },
            "required": ["action"]
        }
    },
    {
        "name": "game_updater",
        "description": (
            "THE ONLY tool for ANY Steam or Epic Games request. "
            "Use for: installing, downloading, updating games, listing installed games, "
            "checking download status, scheduling updates. "
            "ALWAYS call directly for any Steam/Epic/game request. "
            "NEVER use agent_task, browser_control, or web_search for Steam/Epic."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action":    {"type": "STRING",  "description": "update | install | list | download_status | schedule | cancel_schedule | schedule_status (default: update)"},
                "platform":  {"type": "STRING",  "description": "steam | epic | both (default: both)"},
                "game_name": {"type": "STRING",  "description": "Game name (partial match supported)"},
                "app_id":    {"type": "STRING",  "description": "Steam AppID for install (optional)"},
                "hour":      {"type": "INTEGER", "description": "Hour for scheduled update 0-23 (default: 3)"},
                "minute":    {"type": "INTEGER", "description": "Minute for scheduled update 0-59 (default: 0)"},
                "shutdown_when_done": {"type": "BOOLEAN", "description": "Shut down PC when download finishes"},
            },
            "required": []
        }
    },
    {
        "name": "flight_finder",
        "description": "Searches Google Flights and speaks the best options.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "origin":      {"type": "STRING",  "description": "Departure city or airport code"},
                "destination": {"type": "STRING",  "description": "Arrival city or airport code"},
                "date":        {"type": "STRING",  "description": "Departure date (any format)"},
                "return_date": {"type": "STRING",  "description": "Return date for round trips"},
                "passengers":  {"type": "INTEGER", "description": "Number of passengers (default: 1)"},
                "cabin":       {"type": "STRING",  "description": "economy | premium | business | first"},
                "save":        {"type": "BOOLEAN", "description": "Save results to Notepad"},
            },
            "required": ["origin", "destination", "date"]
        }
    },
    {
    "name": "file_processor",
    "description": (
        "Processes any file that the user has uploaded or dropped onto the interface. "
        "Use this when the user refers to an uploaded file and wants an action on it. "
        "Supports: images (describe/ocr/resize/compress/convert), "
        "PDFs (summarize/extract_text/to_word), "
        "Word docs & text files (summarize/fix/reformat/translate), "
        "CSV/Excel (analyze/stats/filter/sort/convert), "
        "JSON/XML (validate/format/analyze), "
        "code files (explain/review/fix/optimize/run/document/test), "
        "audio (transcribe/trim/convert/info), "
        "video (trim/extract_audio/extract_frame/compress/transcribe/info), "
        "archives (list/extract), "
        "presentations (summarize/extract_text). "
        "ALWAYS call this tool when a file has been uploaded and the user gives a command about it. "
        "If the user's command is ambiguous, pick the most logical action for that file type."
    ),
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "file_path": {
                "type": "STRING",
                "description": "Full path to the uploaded file. Leave empty to use the currently uploaded file."
            },
            "action": {
                "type": "STRING",
                "description": (
                    "What to do with the file. Examples by type:\n"
                    "image: describe | ocr | resize | compress | convert | info\n"
                    "pdf: summarize | extract_text | to_word | info\n"
                    "docx/txt: summarize | fix | reformat | translate_hint | word_count | to_bullet\n"
                    "csv/excel: analyze | stats | filter | sort | convert | info\n"
                    "json: validate | format | analyze | to_csv\n"
                    "code: explain | review | fix | optimize | run | document | test\n"
                    "audio: transcribe | trim | convert | info\n"
                    "video: trim | extract_audio | extract_frame | compress | transcribe | info | convert\n"
                    "archive: list | extract\n"
                    "pptx: summarize | extract_text | analyze"
                )
            },
            "instruction": {
                "type": "STRING",
                "description": "Free-form instruction if action doesn't cover it. E.g. 'translate this to Turkish', 'find all email addresses'"
            },
            "format": {
                "type": "STRING",
                "description": "Target format for conversion. E.g. 'mp3', 'pdf', 'csv', 'png'"
            },
            "width":     {"type": "INTEGER", "description": "Target width for image resize"},
            "height":    {"type": "INTEGER", "description": "Target height for image resize"},
            "scale":     {"type": "NUMBER",  "description": "Scale factor for image resize (e.g. 0.5)"},
            "quality":   {"type": "INTEGER", "description": "Quality 1-100 for image/video compress"},
            "start":     {"type": "STRING",  "description": "Start time for trim: seconds or HH:MM:SS"},
            "end":       {"type": "STRING",  "description": "End time for trim: seconds or HH:MM:SS"},
            "timestamp": {"type": "STRING",  "description": "Timestamp for video frame extraction HH:MM:SS"},
            "column":    {"type": "STRING",  "description": "Column name for CSV filter/sort"},
            "value":     {"type": "STRING",  "description": "Filter value for CSV filter"},
            "condition": {"type": "STRING",  "description": "Filter condition: equals|contains|gt|lt"},
            "ascending": {"type": "BOOLEAN", "description": "Sort order for CSV sort (default: true)"},
            "save":      {"type": "BOOLEAN", "description": "Save result to file (default: true)"},
            "destination": {"type": "STRING", "description": "Output folder for archive extract"},
        },
        "required": []
    }
},
    {
    "name": "shutdown_jarvis",
    "description": (
        "Shuts down the assistant completely. "
        "Call this when the user expresses intent to end the conversation, "
        "close the assistant, say goodbye, or stop Jarvis. "
        "The user can say this in ANY language."
    ),
    "parameters": {
        "type": "OBJECT",
        "properties": {},
    }
    },
    {
        "name": "save_memory",
        "description": (
            "Save an important personal fact about the user to long-term memory. "
            "Call this silently whenever the user reveals something worth remembering: "
            "name, age, city, job, preferences, hobbies, relationships, projects, or future plans. "
            "Do NOT call for: weather, reminders, searches, or one-time commands. "
            "Do NOT announce that you are saving — just call it silently. "
            "Values must be in English regardless of the conversation language."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "category": {
                    "type": "STRING",
                    "description": (
                        "identity — name, age, birthday, city, job, language, nationality | "
                        "preferences — favorite food/color/music/film/game/sport, hobbies | "
                        "projects — active projects, goals, things being built | "
                        "relationships — friends, family, partner, colleagues | "
                        "wishes — future plans, things to buy, travel dreams | "
                        "notes — habits, schedule, anything else worth remembering"
                    )
                },
                "key":   {"type": "STRING", "description": "Short snake_case key (e.g. name, favorite_food, sister_name)"},
                "value": {"type": "STRING", "description": "Concise value in English (e.g. Fatih, pizza, older sister)"},
            },
            "required": ["category", "key", "value"]
        }
    },
    {
        "name": "standby_jarvis",
        "description": (
            "Puts JARVIS into STANDBY (sleep) mode: the window hides and JARVIS stops listening "
            'until the user says "Jarvis" (voice wake word), claps twice, shows an open palm, or clicks the tray icon. '
            "Call when the user says things like 'go to sleep', 'standby', 'rest now', "
            "'that's all for now', 'take a break'. Say one short sign-off line first. "
            "Prefer this over shutdown_jarvis unless the user clearly wants to quit/close the app."
        ),
        "parameters": {"type": "OBJECT", "properties": {}},
    },
    {
        "name": "jarvis_controls",
        "description": (
            "Changes JARVIS's own sensors and interface: hand-gesture control, the air-mouse "
            "(control the mouse cursor by moving a hand in front of the webcam), clap-to-wake, the "
            "voice wake word ('say Jarvis'), start-with-Windows autostart, "
            "fullscreen, and the holographic display (portal, workspace, 3D holograms). Use when the user asks e.g. "
            "'turn on gesture control', 'enable air mouse', 'go fullscreen', 'open the portal', "
            "'wake me up when I say Jarvis', 'make JARVIS start when the PC boots', "
            "'show me a hologram of a globe', 'clear the holograms'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action": {
                    "type": "STRING",
                    "description": "gestures_on | gestures_off | air_mouse_on | air_mouse_off | "
                                   "clap_on | clap_off | fullscreen_toggle | "
                                   "wakeword_on | wakeword_off | autostart_on | autostart_off | "
                                   "holo_portal (open the holographic module portal) | holo_workspace (expand/restore) | "
                                   "holo_next_panel | holo_spawn_globe | holo_spawn_brain | holo_spawn_robot | "
                                   "holo_spawn_core | holo_spawn_arch (architecture diagram) | holo_clear (remove holograms)",
                }
            },
            "required": ["action"],
        },
    },
    {
        "name": "send_email",
        "description": (
            "Sends a real e-mail from the user's own mailbox over SMTP (Gmail/Outlook/Yahoo/Zoho…). "
            "Use whenever the user says 'e-mail / email / mail someone …'. Compose a proper, natural "
            "BODY from what the user dictated — keep their intent and facts, fix the grammar, add a "
            "greeting and sign off as the user. 'to' may be a contact name or an address. "
            "If the user wants to attach the file they dropped/uploaded, put its path in 'attachment'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "to":        {"type": "STRING", "description": "Recipient name from the contact book, or an e-mail address"},
                "subject":   {"type": "STRING", "description": "Short subject line"},
                "body":      {"type": "STRING", "description": "The full e-mail body written for the recipient"},
                "cc":        {"type": "STRING", "description": "Optional second recipient"},
                "attachment": {"type": "STRING", "description": "Optional full path of a file to attach"},
            },
            "required": ["to", "body"]
        }
    },
    {
        "name": "save_contact",
        "description": (
            "Adds or updates a person in the local contact book (name + phone and/or e-mail), "
            "so later 'text …' / 'e-mail …' commands can resolve the name. "
            "Call whenever the user introduces someone's number or address "
            "('save mom's number 9876…', 'this is Mr. Patel, patel@…, remember him'). "
            "Numbers in international format (+91…, +1…) work best."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "name":  {"type": "STRING", "description": "How the user refers to the person ('Mom', 'Mr. Patel')"},
                "phone": {"type": "STRING", "description": "Phone number with country code if known"},
                "email": {"type": "STRING", "description": "E-mail address if given"},
                "note":  {"type": "STRING", "description": "Optional: relationship, role, etc."},
            },
            "required": ["name"]
        }
    },
    {
        "name": "list_contacts",
        "description": "Lists the saved contact book. Use when the user asks who JARVIS can text or e-mail.",
        "parameters": {"type": "OBJECT", "properties": {}}
    },
    {
        "name": "call_report",
        "description": (
            "Reports who called JARVIS's phone line recently and what they said (transcripts of "
            "autonomously answered calls). Use for 'who called?', 'missed calls?', 'any messages for me?', "
            "or when the 🤙 'call me' hand gesture fires. Summarise the returned digest out loud."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "limit": {"type": "INTEGER", "description": "How many recent calls (default 5)"},
            },
            "required": []
        }
    },
    {
        "name": "show_hologram",
        "description": (
            "Builds a floating 3D hologram of ANYTHING the user wants to see, in the holographic "
            "workspace: 'show me the solar system', 'hologram of a rocket', 'display a DNA helix', "
            "'project a map of Earth', 'show my CPU as an energy core', 'build a house hologram'. "
            "Pick the closest SUBJECT and, if the user named a colour, pass it as COLOUR. "
            "The dashboard auto-selects the best model; say one short line after calling."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "subject": {"type": "STRING", "description": "What to project — free words: 'human heart', 'Barca vs Madrid', 'the Eiffel tower', 'stock chart'…"},
                "detail":  {"type": "STRING", "description": "Optional one-line caption shown next to the hologram"},
                "colour":  {"type": "STRING", "description": "Optional hue: red | orange | yellow | green | cyan | blue | violet | magenta | rainbow"},
            },
            "required": ["subject"]
        }
    },
    {
        "name": "make_3d_model",
        "description": (
            "DESIGNS AND BUILDS A REAL 3D MODEL FILE of anything the user asks for ('make a 3D model of a race car', "
            "'design a house for me', 'create a robot model in blue', 'build a 3D chair I can print'). Saves .glb "
            "(3D Viewer / Blender) and .stl (3D printing) files, opens the model on screen automatically and projects it "
            "as a hologram. Use this — not show_hologram — whenever the user wants a model MADE / CREATED / DESIGNED / BUILT "
            "or a file. Takes 5-30 seconds; say one short line that you're building it."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "description": {"type": "STRING", "description": "What to build, with any details the user gave: 'red sports car with spoiler', 'two-storey house with garage'"},
                "colour": {"type": "STRING", "description": "Optional main colour"},
                "open": {"type": "STRING", "description": "'false' only if the user said not to open it"},
            },
            "required": ["description"]
        }
    },
    {
        "name": "email_inbox",
        "description": (
            "Reads and answers the user's e-mail inbox. action=check lists unread mail (numbered); read gives one mail "
            "(index from the last check); reply answers one (index + instructions, JARVIS writes it; or body = exact text); "
            "auto_on / auto_off / auto_status switch AUTOMATIC replies to incoming mail on or off "
            "('answer my emails for me', 'reply to everyone automatically'). Before replying to a mail the user hasn't heard, "
            "read it out first."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action": {"type": "STRING", "description": "check | read | reply | auto_on | auto_off | auto_status"},
                "index": {"type": "INTEGER", "description": "1-based number from the last check"},
                "instructions": {"type": "STRING", "description": "What the reply should say, in the user's words"},
                "body": {"type": "STRING", "description": "Exact reply text (only if the user dictated it word for word)"},
            },
            "required": ["action"]
        }
    },
    {
        "name": "work_watch",
        "description": (
            "Watches the user's work in the background: every few minutes a screenshot is checked for errors, typos and "
            "problems, notes are kept, and the user is told about real problems. action=start ('keep an eye on my work', "
            "'check my work in the background'), stop, check (look at the screen right now and review it), "
            "summary ('what did I work on today?'), status."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action": {"type": "STRING", "description": "start | stop | check | summary | status"},
                "interval_minutes": {"type": "NUMBER", "description": "Optional, for start: minutes between checks (default 2)"},
                "hours": {"type": "NUMBER", "description": "Optional, for summary: how many hours back (default 12)"},
            },
            "required": ["action"]
        }
    },
]
