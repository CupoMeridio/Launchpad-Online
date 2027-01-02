# Launchpad Online

[![PWA](https://img.shields.io/badge/PWA-Ready-brightgreen.svg)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps)
[![Web MIDI](https://img.shields.io/badge/Web_MIDI-Supported-blue.svg)](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API)
[![Web Audio](https://img.shields.io/badge/Web_Audio-API-orange.svg)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)
<img width="1253" height="314" alt="7606f975-ccbb-4f80-a0a7-71dee76af1a9 clean" src="https://github.com/user-attachments/assets/6cec6802-7741-411d-a07b-5900a5490693" />

**Launchpad Online** is a Progressive Web App (PWA) for creating, customizing and playing Launchpad projects, right in the browser. Everything works on the on-screen Launchpad, and on a real Novation Launchpad if you connect one.

You can assign sounds and lights to the pads, draw your own light animations and hear the result at once, without installing a DAW or writing text files by hand. You can also start from the built-in library, which brings back well-known projects made for other software, such as Ableton Live and UniPad: some of them are now hard to find.

## Demo & Media

### Video Presentation
*Coming Soon*
<!-- [![Video Demo](https://img.shields.io/badge/Video-Watch_the_Demo-red?style=for-the-badge&logo=youtube)](YOUR_VIDEO_LINK) -->

### Screenshots
*Coming Soon*
<!-- 
| Main Interface | Customization |
| :---: | :---: |
| ![Main UI](https://via.placeholder.com/400x225?text=Main+UI+Screenshot) | ![Customization](https://via.placeholder.com/400x225?text=Customization+Screenshot) |
| *8x8 grid with real-time visual feedback* | *Skin and layout customization menu* | 
-->

---

## Key Features

- **Modular Animation Engine**: Over 240 built-in light effects, most of them available in fourteen colors, for the grid and for the buttons around it.
- **Hardware Integration**: Support for Novation Launchpad and compatible controllers via Web MIDI API.
- **Audio Core & Visualizer**: 
  - Audio engine based on Web Audio API for sample playback.
  - Real-time audio visualizer with customizable rendering options.
- **In-App Studio Creator**: Integrated visual editor to build, customize, and configure projects directly within the application, featuring live preview and complete project ZIP export and import.
- **Tutorial**: Learn to play a project. Watch it being played by itself, with a border on each pad that fills up until the moment to press it, or take your turn: the song waits for you to press the right pads. You can slow it down, repeat a page and start from any point. It is there for the projects that hold a recorded performance.
- **Performance Recording**: Record your own performance in the Studio while you play, on screen or on the Launchpad. It is saved in the project, for the tutorial.
- **Custom Light Editor**: Draw your own animations frame by frame, painting directly on the pads, on screen or on the Launchpad.
- **Multisampling Support**: Multi-step audio and light sequence assignment per pad with round-robin playback and momentary hold preview.
- **Automatic Page Change**: A pad can also lead to another page when pressed, so that a performance goes on without reaching for the page buttons. You choose it in the Studio, for each step of the pad; players can turn it off in the options.
- **App Performance Options**: On a slow device, video backgrounds, pad glow and the audio visualizer can be turned off for every project.
- **Customization & Aesthetics**:
  - **Launchpad Skins**: Change the appearance of the digital controller, including support for button stickers/decals.
  - **Dynamic Backgrounds**: Decorative background images and video loops to enhance performance videos.
  - **Layout Control**: Rotation and scalability settings for optimal visuals.
- **Multi-language Support (Localization)**: Full internationalization support with English, Italian, German, French, and Spanish locales.
- **PWA Ready**: Installable as a native app on desktop and mobile, with offline support.
- **Project Management**: Project loading via JSON files with support for up to 8 pages (512 total sounds). A project exported by the Studio can also be loaded from the PC as a `.zip` straight from the project picker.
- **Built-in Project Library**: A growing collection of projects ready to be played, converted from Ableton Live and UniPad, in many cases with their original lights recreated. Search, filters and sorting help you find the right one.
- **Imported Project Library**: Projects loaded from a `.zip` are copied into IndexedDB and stay in the picker after a restart, marked as imported, until you remove them from the device. The picker shows how much space they take, alongside the browser's estimate of total site storage, and can delete them all at once. The original file can be deleted or moved afterwards: the app reads only its saved copy. Clearing site data, or the browser evicting storage under pressure, removes imported projects; if storage is full the project still plays for the current session and the app says it was not saved.
- **Single-Tab Guard**: The app is designed for one tab. When it is opened in a second tab, a warning explains that the two windows do not share the project list; closing the extra tab or reloading keeps them aligned.

---

## Roadmap & Future Ideas

Planned features for future development:

- **Song Slicing in the Studio**: Load a whole song and cut it into samples without leaving the app: tap along while it plays to place the cuts, adjust them on the waveform, then assign the pieces to the pads.
- **Ableton and UniPad Project Import**: Open the `.zip` of a Launchpad project made for Ableton Live or UniPad and convert it automatically, sounds and lights included, so that it can be played and edited in the Studio.
- **Loop Buttons**: Pads with a special loop function, which keep repeating the same sound, either back to back or at a fixed interval, until they are stopped.
- **Project Library Expansion**: Continuous addition of ready-to-play projects to the built-in library.
- **Performance Optimization**: Continuous research into app optimization to ensure lightweight and fast execution across browsers and the widest possible range of devices.
- **Asset Compression & Memory Management**: Implementation of methods to reduce or compress the size of video and audio assets (currently .mp4 and .wav) to make the app lighter and less memory-intensive.

---

## Getting Started

### Online Access
The easiest way to use the application is via the live demo:
**[https://cupomeridio.github.io/Launchpad-Online/](https://cupomeridio.github.io/Launchpad-Online/)**

*The online version is updated automatically and supports PWA installation directly from the browser.*

### Local Installation (Alternative)
If you wish to run the project locally or contribute to development:

1. **Prerequisites**: A modern browser with Web MIDI and Web Audio support (Chrome, Edge, Opera).
2. **Clone the repository**:
   ```bash
   git clone https://github.com/your-username/Launchpad-Online.git
   cd Launchpad-Online
   ```
3. **Start a local server**: A static server is required for MIDI and PWA features.
   - **VS Code**: Use the **Live Server** extension, but open the page on `http://localhost:5500` (set `liveServer.settings.host` to `localhost`): YouTube refuses to embed its player when the page is served from `127.0.0.1`, so the tutorial video would show "Video unavailable".
   - **Terminal**: Run `npx http-server`.

---

## Project Structure

```text
Launchpad-Online/
├── assets/                 # Media resources
│   ├── icons/              # App icons and favicons
│   ├── images/             # UI images and launchpad covers
│   └── videos/             # Background video loops
├── css/                    # Application styling
│   ├── creator.css         # Studio Creator, Inspector & Multisampling styles (lazy-loaded)
│   ├── launchpad.css       # Launchpad-specific styles & LED rendering
│   ├── sidebar.css         # Collapsible sidebar, tabs & navigation styles
│   └── style.css           # Core theme variables, layout & base controls
├── js/                     # Application logic
│   ├── creator/            # Studio Creator view (lazy-loaded)
│   │   ├── index.js        # Open/close, pad source, single session-change dispatcher
│   │   ├── padEditor.js    # Page tabs, pad grid, pad inspector (steps, sample, timing)
│   │   ├── lightPicker.js  # Animation catalog, presets, dynamic text lights
│   │   ├── themeEditor.js  # Draft appearance (background, skin, icon, visualizer, layout)
│   │   ├── animationEditor.js # Custom Lights view: animation library, frames, brush, drawing on the pads
│   │   ├── preview.js      # Pad step preview and hold-to-play
│   │   ├── performanceRecording.js # Live test: record, play back and delete the performance
│   │   ├── importExport.js # Project .zip export and import
│   │   └── dom.js          # Small DOM helpers
│   ├── creatorSession/     # Studio Creator session: draft, metadata and animation editing
│   ├── animations/         # Built-in light effects, by category
│   ├── midi-profiles/      # Hardware drivers (Legacy, RGB, Registry)
│   ├── vendor/             # Third-party utilities (JSZip)
│   ├── animationClasses.js # Animation class definitions
│   ├── animationData.js    # Animation data and structures
│   ├── animationEngine.js  # Core animation rendering engine
│   ├── animationLibrary.js # Registry of available animations
│   ├── appearance.js       # Applies a project's appearance to the UI
│   ├── appearanceModel.js  # Pure appearance normalization
│   ├── app.js              # Entry point / composition root (no state, no exports)
│   ├── audio.js            # Web Audio API engine
│   ├── concurrency.js      # Bounded-concurrency helper (audio loading, zip import)
│   ├── constants.js        # Global constants and grid definitions
│   ├── creatorLoader.js    # Lazy loader for the Studio Creator module and styles
│   ├── customAnimationModel.js # Custom (user-drawn) light animations: frames, validation, compilation
│   ├── customAnimations.js # Custom animation playback and registry (project + Studio draft)
│   ├── decorativeEffects.js # Options switches for the heavy decorative effects
│   ├── dialog.js           # Native dialog helpers
│   ├── formControls.js     # Reusable form controls (slider + number input)
│   ├── i18n.js             # Locale loading and translation lookup
│   ├── importedProjects.js # Saved imported projects: catalog entries and runtime rebuild
│   ├── importedProjectStore.js # IndexedDB persistence for imported project archives
│   ├── interaction.js      # User interaction handling
│   ├── launchpadView.js    # On-screen Launchpad models (Classic, MK3, Pro, Pro MK3)
│   ├── lights.js           # Light animation engine and presets
│   ├── logger.js           # Diagnostics
│   ├── midi.js             # Native Web MIDI hardware integration
│   ├── notifications.js    # On-screen toast notifications
│   ├── performanceModel.js # Recorded performance: format, timeline, cues
│   ├── performancePlayer.js # Runs a performance in time
│   ├── performancePractice.js # "Your turn": what to press next, and whether it was right
│   ├── performanceRecorder.js # Writes down what is played as a performance
│   ├── physicalInterface.js # Physical Launchpad mapping & batching
│   ├── project.js          # Project and page management
│   ├── projectBrowser.js   # Project picker: search, filters, sorting, imports
│   ├── projectModel.js     # Pure project normalization and path resolution
│   ├── projectState.js     # Runtime state: active project (atomic commit), loading status, page
│   ├── projectCreatorModel.js # Creator data model & validation
│   ├── projectCreatorState.js # Creator session state & business logic
│   ├── projectValidator.js # Project file validation
│   ├── projectZip.js       # Standalone project .zip import/export
│   ├── static-data.json    # Static configuration data
│   ├── background.js       # Background media controller (videos & images)
│   ├── settings.js         # Centralized application settings & safe persistence
│   ├── singleInstance.js   # Second-tab warning
│   ├── staticCatalog.js    # Built-in catalog (projects, videos, skins) loader
│   ├── sidebarNavigator.js # Side menu driven by the Launchpad arrows (highlight, act, back)
│   ├── topRowControls.js   # Launchpad top row: stop all, menu, restart sequences, arrows
│   ├── tutorial.js         # Tutorial: controls, and cues on the pads
│   ├── launchpadAppearance.js # Launchpad skin, stickers, icon, rotation/size (preference vs project override)
│   ├── ui.js               # UI shell: sidebar, menus, tabs, accent colour, resizable panels
│   ├── visibilityManager.js # Page visibility changes
│   ├── visualizerManager.js # Shared visualizer instance
│   ├── visualizer-controls.js # Visualizer UI controls
│   ├── visualizer.js       # Audio visualizer logic
│   └── webInterface.js     # Virtual Launchpad interface
├── locales/                # Internationalization (i18n)
│   ├── de.json
│   ├── en.json
│   ├── es.json
│   ├── fr.json
│   └── it.json
├── projects/               # Performance projects (JSON + Samples)
│   └── [Project Name]/
├── scripts/                # Catalog and media manifest generation
├── tests/                  # Automated tests (npm test)
├── ANIMATIONS.md           # List of the built-in light effects
├── index.html              # Main HTML entry point
├── manifest.json           # PWA manifest
├── package.json            # NPM configuration
├── service-worker.js       # Offline support and caching
└── README.md               # Project documentation
```

### Adding or updating a project

Each folder in `projects/` is self-describing: its JSON declares the catalog metadata (`artist`, `title`, `creator`, `difficulty`, `origin`, `targetDevice`, `description`, `video`). After adding a project or editing those fields, regenerate the built-in catalog:

```bash
npm run catalog
```

The Studio Creator writes the same fields when it exports a project.

---

## Contributing

Contributions are welcome. If you have proposals for new animations, interface improvements, or compatibility profiles for new MIDI controllers:

1. Fork the project.
2. Create a branch for your change (`git checkout -b feature/NewFeature`).
3. Commit your changes (`git commit -m 'Add NewFeature'`).
4. Push to the branch (`git push origin feature/NewFeature`).
5. Open a Pull Request.

---

## License and Credits

The code is distributed under the MIT License: see [LICENSE](LICENSE).

The license does not cover the projects in the `projects/` folder. They were made by members of the Launchpad community, and their sounds, lights and images belong to their authors and rights holders. The background videos and the Launchpad covers are not covered either. See [CREDITS](CREDITS.md) for authors and sources.
