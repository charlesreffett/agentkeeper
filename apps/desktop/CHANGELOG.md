# Changelog

## [0.12.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.11.1...desktop-v0.12.0) (2027-01-02)


### Features

* add machine linking between runtimes ([#275](https://github.com/charlesreffett/agentkeeper/issues/275)) ([3833141](https://github.com/charlesreffett/agentkeeper/commit/3833141d78097463cb0ebb43193648b1a092e497))
* connect, delegate between, and set up remote runtimes ([#283](https://github.com/charlesreffett/agentkeeper/issues/283)) ([3aaa23e](https://github.com/charlesreffett/agentkeeper/commit/3aaa23e49be0054728a53da4d8f4284742a83386))
* create a pull request from a session ([#269](https://github.com/charlesreffett/agentkeeper/issues/269)) ([fe416ea](https://github.com/charlesreffett/agentkeeper/commit/fe416ea13ad7d51c1331c9a718aa288a92cac5ca))
* generate short names for session worktrees ([#278](https://github.com/charlesreffett/agentkeeper/issues/278)) ([7d42764](https://github.com/charlesreffett/agentkeeper/commit/7d427645dae6bc523fc3d9ca76114f4ec065a457))
* keep the computer awake while agents work ([#268](https://github.com/charlesreffett/agentkeeper/issues/268)) ([5c2bef2](https://github.com/charlesreffett/agentkeeper/commit/5c2bef2954128e669fe2a8c232ee133c792edfdd))
* make desktop keyboard shortcuts editable ([#274](https://github.com/charlesreffett/agentkeeper/issues/274)) ([10074ac](https://github.com/charlesreffett/agentkeeper/commit/10074acab6e278aad90a4a4cb56f0d1cd66b0d40))
* manage and clone projects on any runtime, and stop deleting plans ([#284](https://github.com/charlesreffett/agentkeeper/issues/284)) ([f95d315](https://github.com/charlesreffett/agentkeeper/commit/f95d3156c3933a08bccfb6d750f03ce58631486b))
* paginate conversations and index message search ([#282](https://github.com/charlesreffett/agentkeeper/issues/282)) ([e662b9c](https://github.com/charlesreffett/agentkeeper/commit/e662b9cff01bc819eed37af313869974d4fab289))
* preview and install skill packages across harnesses ([#285](https://github.com/charlesreffett/agentkeeper/issues/285)) ([ff34bb1](https://github.com/charlesreffett/agentkeeper/commit/ff34bb17089865a4c14b53e9438232cd38bbdc81))
* reduce database growth and add storage controls ([#280](https://github.com/charlesreffett/agentkeeper/issues/280)) ([a7c56fe](https://github.com/charlesreffett/agentkeeper/commit/a7c56fe2bbd54db7b754b6e3de3217e516c5bd31))
* run test launches in the background ([#273](https://github.com/charlesreffett/agentkeeper/issues/273)) ([284722c](https://github.com/charlesreffett/agentkeeper/commit/284722c0bbfd8cdea2908f60b0ba595a5130de3a))
* say why a session alerts, badge the app icon, and mute ([#271](https://github.com/charlesreffett/agentkeeper/issues/271)) ([b559d38](https://github.com/charlesreffett/agentkeeper/commit/b559d38491c6d1fa3bbf3dbee7064b40fdda5f05))
* start workflows on more pull request events ([#270](https://github.com/charlesreffett/agentkeeper/issues/270)) ([afd4d56](https://github.com/charlesreffett/agentkeeper/commit/afd4d569d2ad0aa1c8f71ff80a2e8be42c4e3314))
* support cross-machine session delegation ([#276](https://github.com/charlesreffett/agentkeeper/issues/276)) ([7201631](https://github.com/charlesreffett/agentkeeper/commit/72016315a14a441912e399496235d73a3132c527))
* transfer and integrate delegated Git changes ([#277](https://github.com/charlesreffett/agentkeeper/issues/277)) ([6ba9653](https://github.com/charlesreffett/agentkeeper/commit/6ba96536406a53b562a803467c2b818700ec6458))


### Bug Fixes

* split large runtime responses across frames ([#281](https://github.com/charlesreffett/agentkeeper/issues/281)) ([3c02cc4](https://github.com/charlesreffett/agentkeeper/commit/3c02cc435db7a4b29a8192d7c139bc9ed788d85c))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @agentkeeper/core bumped to 0.5.1
    * @agentkeeper/sdk bumped to 0.6.0

## [0.11.1](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.11.0...desktop-v0.11.1) (2026-12-28)


### Bug Fixes

* clear the sent message when the session changes mid-send ([#264](https://github.com/charlesreffett/agentkeeper/issues/264)) ([b49ff5d](https://github.com/charlesreffett/agentkeeper/commit/b49ff5d49f26ae9d74b9971922a413d34d551f5f))
* open sessions at the newest message ([#265](https://github.com/charlesreffett/agentkeeper/issues/265)) ([6bc2db3](https://github.com/charlesreffett/agentkeeper/commit/6bc2db3e61b79b62d6f82a668ef36c4f370358c8))
* stay on the open session when another one finishes starting ([#266](https://github.com/charlesreffett/agentkeeper/issues/266)) ([5b37d9c](https://github.com/charlesreffett/agentkeeper/commit/5b37d9c468babdab623c2e9388527b5f709b261b))

## [0.11.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.10.0...desktop-v0.11.0) (2026-12-28)


### Features

* create and manage disposable environments from project recipes ([#245](https://github.com/charlesreffett/agentkeeper/issues/245)) ([012ace1](https://github.com/charlesreffett/agentkeeper/commit/012ace1aabea215b5a1d9222081012ecbdda3612))
* dismiss usage limits and errors on desktop and iOS ([#258](https://github.com/charlesreffett/agentkeeper/issues/258)) ([ece94c9](https://github.com/charlesreffett/agentkeeper/commit/ece94c943a94910a8449429cd4982b1e4cbac2dd))
* finish plugin setup when installing on a server ([#254](https://github.com/charlesreffett/agentkeeper/issues/254)) ([d1d3da7](https://github.com/charlesreffett/agentkeeper/commit/d1d3da72e664e1f5a296d6a87e030e4751ba41e9))
* keep agents running when AgentKeeper is closed ([#253](https://github.com/charlesreffett/agentkeeper/issues/253)) ([cc4290e](https://github.com/charlesreffett/agentkeeper/commit/cc4290ed7ae54b874f84ef9b9dca6e6dac7cb48c))
* open and drive a remote session's localhost pages in the desktop ([#244](https://github.com/charlesreffett/agentkeeper/issues/244)) ([f6fa31b](https://github.com/charlesreffett/agentkeeper/commit/f6fa31b9789e890a8ed6fa036c6f0527a6066bfa))
* pair the iPhone app by key and save several computers ([#250](https://github.com/charlesreffett/agentkeeper/issues/250)) ([d476348](https://github.com/charlesreffett/agentkeeper/commit/d4763489236224c56859dee3e342ba06ec996c25))
* publish Linux server packages with desktop releases ([#260](https://github.com/charlesreffett/agentkeeper/issues/260)) ([02b70e5](https://github.com/charlesreffett/agentkeeper/commit/02b70e58a5a730f59860ca95ad67f6bc0cb4b1a0))
* run agentkeeperd as a server runtime and connect over SSH ([#241](https://github.com/charlesreffett/agentkeeper/issues/241)) ([ab16cd1](https://github.com/charlesreffett/agentkeeper/commit/ab16cd10e5d7b9abcd461cb3b4d44a0c7aacc5ee))
* run plugin backends on the machine that holds the project ([#247](https://github.com/charlesreffett/agentkeeper/issues/247)) ([23f337a](https://github.com/charlesreffett/agentkeeper/commit/23f337a44fbb11f64ca491b6c7bb6e272028509f))
* run the phone and MCP servers in the runtime and pair devices ([#246](https://github.com/charlesreffett/agentkeeper/issues/246)) ([c3a2576](https://github.com/charlesreffett/agentkeeper/commit/c3a2576e218ab8a3c0c3772c90e3c28d79892c80))
* run workflows on schedules and provider events ([#256](https://github.com/charlesreffett/agentkeeper/issues/256)) ([e9d784c](https://github.com/charlesreffett/agentkeeper/commit/e9d784c5339bbb27b366eeb65cbce00b7fd3ec36))
* work with several runtimes at once ([#251](https://github.com/charlesreffett/agentkeeper/issues/251)) ([0db3e4d](https://github.com/charlesreffett/agentkeeper/commit/0db3e4d6acbab33ce742466f6c9f02bd4dc7dfc2))


### Bug Fixes

* create concurrent worktrees safely and retry unstarted assignments ([#243](https://github.com/charlesreffett/agentkeeper/issues/243)) ([14d535a](https://github.com/charlesreffett/agentkeeper/commit/14d535a115d40cea7aa9ed1ae1aaa86dc6aaa958))
* keep project remotes up to date on every runtime ([#255](https://github.com/charlesreffett/agentkeeper/issues/255)) ([9092f9d](https://github.com/charlesreffett/agentkeeper/commit/9092f9d88eaba81857d9a3d26f6ee30601d78c72))
* open the project and branch menus above the session ([#259](https://github.com/charlesreffett/agentkeeper/issues/259)) ([7b3a3c4](https://github.com/charlesreffett/agentkeeper/commit/7b3a3c47fb35b9d016ea338fc2281c64b64e63b5))
* recover runtime connections and add runtime upgrades ([#248](https://github.com/charlesreffett/agentkeeper/issues/248)) ([548502e](https://github.com/charlesreffett/agentkeeper/commit/548502ef565fa9b08d31560259a9716f69c7d5bd))
* restore window dragging from the chat and sidebar headers ([#240](https://github.com/charlesreffett/agentkeeper/issues/240)) ([8c39f8b](https://github.com/charlesreffett/agentkeeper/commit/8c39f8b672c2ba4aee9c7dcb9fc20cbb01f754b4))
* save MCP servers and load them in sessions ([#261](https://github.com/charlesreffett/agentkeeper/issues/261)) ([096bd1c](https://github.com/charlesreffett/agentkeeper/commit/096bd1c1e77420c47a2bdddbc7e0ea4569527c58))
* show browser pop-ups and failed-load messages again ([#249](https://github.com/charlesreffett/agentkeeper/issues/249)) ([d27a74c](https://github.com/charlesreffett/agentkeeper/commit/d27a74cc5a5b5eb44b4a8e0e3ae84a4f6730b804))
* show dictated text in the composer while speaking ([#262](https://github.com/charlesreffett/agentkeeper/issues/262)) ([d78fde0](https://github.com/charlesreffett/agentkeeper/commit/d78fde01f212623ee94917c3aac7a5bc524cb617))
* suspend idle environments while a desktop is connected ([#252](https://github.com/charlesreffett/agentkeeper/issues/252)) ([8f3b8fe](https://github.com/charlesreffett/agentkeeper/commit/8f3b8fea78b9b70deb073c7759e5d4321b72e18e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @agentkeeper/core bumped to 0.5.0
    * @agentkeeper/sdk bumped to 0.5.0

## [0.10.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.9.0...desktop-v0.10.0) (2026-12-23)


### Features

* add a unified attention inbox to the desktop app ([#231](https://github.com/charlesreffett/agentkeeper/issues/231)) ([b13ea32](https://github.com/charlesreffett/agentkeeper/commit/b13ea3231193ebbf16c5ee9e836a0a40260c4c3f))
* add GitHub Copilot ACP adapter ([#224](https://github.com/charlesreffett/agentkeeper/issues/224)) ([00d59b6](https://github.com/charlesreffett/agentkeeper/commit/00d59b668a5509e104b54a01ef22d8b0d6121c42))
* add managed Kokoro speech integration ([#225](https://github.com/charlesreffett/agentkeeper/issues/225)) ([d5cac75](https://github.com/charlesreffett/agentkeeper/commit/d5cac75cb5b0cc108b7251aa35bd3a423ec68ad6))
* add workflow approvals and remote connection recovery ([#229](https://github.com/charlesreffett/agentkeeper/issues/229)) ([09ba5df](https://github.com/charlesreffett/agentkeeper/commit/09ba5df532cca852b8a3d8cc4e6777512fcda54f))
* connect project actions to browser evidence ([#228](https://github.com/charlesreffett/agentkeeper/issues/228)) ([67b9fca](https://github.com/charlesreffett/agentkeeper/commit/67b9fca14c06aeec0564d37aadf9f7f4a5c82938))
* connect pull request feedback to sessions and the Inbox ([#236](https://github.com/charlesreffett/agentkeeper/issues/236)) ([8ccc658](https://github.com/charlesreffett/agentkeeper/commit/8ccc65888e03a098803846774b3a1c48f398b6ca))
* preserve review evidence through task cleanup ([#227](https://github.com/charlesreffett/agentkeeper/issues/227)) ([d9986cc](https://github.com/charlesreffett/agentkeeper/commit/d9986cc730a766b5d3b58d4c2443f5f62feb7c58))
* quote or read selected transcript text ([#233](https://github.com/charlesreffett/agentkeeper/issues/233)) ([eaac761](https://github.com/charlesreffett/agentkeeper/commit/eaac76140aa4524398c53ad2f5095e0ea4b627c4))
* resume Claude Code and Codex sessions between chat and terminal ([#237](https://github.com/charlesreffett/agentkeeper/issues/237)) ([54a8d26](https://github.com/charlesreffett/agentkeeper/commit/54a8d26ac999f25d17556009189ab1f348798a6a))
* schedule lead continuation after worker results ([#222](https://github.com/charlesreffett/agentkeeper/issues/222)) ([6b87bad](https://github.com/charlesreffett/agentkeeper/commit/6b87bad3db9b9e267bcdce3c4b3c35d176f621a1))
* show lead navigation and managed assignment activity ([#223](https://github.com/charlesreffett/agentkeeper/issues/223)) ([9afaa10](https://github.com/charlesreffett/agentkeeper/commit/9afaa107e3f68358942d34fdece25415870d0a03))
* unify pane layout around docking regions ([#230](https://github.com/charlesreffett/agentkeeper/issues/230)) ([28a6ce4](https://github.com/charlesreffett/agentkeeper/commit/28a6ce452f2b95313e947e1081e7a25a4e42be9f))
* uninterruptible reader with read-from-here and follow-along ([#235](https://github.com/charlesreffett/agentkeeper/issues/235)) ([f9ca8e2](https://github.com/charlesreffett/agentkeeper/commit/f9ca8e2666cf8d8b3babfb5c82d9f0a8c310d594))


### Bug Fixes

* default independent work to grouped sessions ([#221](https://github.com/charlesreffett/agentkeeper/issues/221)) ([c49c70e](https://github.com/charlesreffett/agentkeeper/commit/c49c70e860e912c752fa751d5fe3a6573d84a45e))
* isolate development profiles by checkout ([#226](https://github.com/charlesreffett/agentkeeper/issues/226)) ([1458600](https://github.com/charlesreffett/agentkeeper/commit/14586000d5a9802bf9b41764644e64abf530aeeb))
* keep speech playing when AgentKeeper loses focus ([#234](https://github.com/charlesreffett/agentkeeper/issues/234)) ([a4f8bb1](https://github.com/charlesreffett/agentkeeper/commit/a4f8bb156e35ca0c5abebc41e23118236fe5326a))
* keep the real profile for the primary development checkout ([#232](https://github.com/charlesreffett/agentkeeper/issues/232)) ([1a49529](https://github.com/charlesreffett/agentkeeper/commit/1a495291f90ebe73040b5faf962ae66bc448211f))
* preview reasoning options for the browsed harness ([#219](https://github.com/charlesreffett/agentkeeper/issues/219)) ([1843fc9](https://github.com/charlesreffett/agentkeeper/commit/1843fc96286683d9ffbd82dccddbf2c4f8859940))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @agentkeeper/core bumped to 0.4.1
    * @agentkeeper/sdk bumped to 0.4.0

## [0.9.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.8.1...desktop-v0.9.0) (2026-12-20)


### Features

* add global and in-session message search ([#215](https://github.com/charlesreffett/agentkeeper/issues/215)) ([93a7c8d](https://github.com/charlesreffett/agentkeeper/commit/93a7c8d94fe4984facfddeaa555b4c297ed96248))
* add settings search with localized intent matching ([#214](https://github.com/charlesreffett/agentkeeper/issues/214)) ([576abaf](https://github.com/charlesreffett/agentkeeper/commit/576abaf830138501f48b9079a0a57196ce91239d))
* integrate proactive delegation and reviewer defaults ([#217](https://github.com/charlesreffett/agentkeeper/issues/217)) ([0d48256](https://github.com/charlesreffett/agentkeeper/commit/0d482562e479eead8d5f5e9591f6d6268217f7db))
* redesign the right panel around movable panes ([#216](https://github.com/charlesreffett/agentkeeper/issues/216)) ([4dde6fb](https://github.com/charlesreffett/agentkeeper/commit/4dde6fbdacaea25d222e2e158942afc62c4c64ca))
* save settings automatically on change ([#209](https://github.com/charlesreffett/agentkeeper/issues/209)) ([8cacb0c](https://github.com/charlesreffett/agentkeeper/commit/8cacb0cb1a2ec7277f03eea454b4e71109aeaf12))
* surface sessions that need attention ([#212](https://github.com/charlesreffett/agentkeeper/issues/212)) ([ab5a1b4](https://github.com/charlesreffett/agentkeeper/commit/ab5a1b426c69d102dba38b2e1da672e07c3a7e2b))


### Bug Fixes

* route standalone chats through session groups ([#210](https://github.com/charlesreffett/agentkeeper/issues/210)) ([912c393](https://github.com/charlesreffett/agentkeeper/commit/912c393e84ac4324b415ac75d32418082a3a6eb6))
* separate runtime instructions from user messages ([#218](https://github.com/charlesreffett/agentkeeper/issues/218)) ([5a05ac6](https://github.com/charlesreffett/agentkeeper/commit/5a05ac6b8f34acf49f0a3f1fb098cb6821b70d07))

## [0.8.1](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.8.0...desktop-v0.8.1) (2026-12-19)


### Bug Fixes

* keep harness update pill visible ([#207](https://github.com/charlesreffett/agentkeeper/issues/207)) ([23fd3a9](https://github.com/charlesreffett/agentkeeper/commit/23fd3a9aaf1e4b8c48f18dbe4d688e96fe011df6))

## [0.8.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.7.0...desktop-v0.8.0) (2026-12-18)


### Features

* add session orchestration preview ([#205](https://github.com/charlesreffett/agentkeeper/issues/205)) ([dc56617](https://github.com/charlesreffett/agentkeeper/commit/dc56617d9645b242e27f370de3e205189eee1e3b))
* add workflow definitions and durable checkpoints ([#202](https://github.com/charlesreffett/agentkeeper/issues/202)) ([bee5731](https://github.com/charlesreffett/agentkeeper/commit/bee5731ff06bba0440768ecd8618ef20fc021444))
* merge composer session controls into one menu ([#204](https://github.com/charlesreffett/agentkeeper/issues/204)) ([be83093](https://github.com/charlesreffett/agentkeeper/commit/be83093162586f26c4bb131d312d25ee10102864))

## [0.7.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.6.0...desktop-v0.7.0) (2026-12-16)


### Features

* add a focus layout with the chat floating over the right panel ([#199](https://github.com/charlesreffett/agentkeeper/issues/199)) ([19a2e08](https://github.com/charlesreffett/agentkeeper/commit/19a2e084942b0d3446b40834c90acefb4318ea8d))
* add in-app browser, agent browser tools, and link rules ([#193](https://github.com/charlesreffett/agentkeeper/issues/193)) ([4e4bfe1](https://github.com/charlesreffett/agentkeeper/commit/4e4bfe10d77e9df6085b559ad6d63e0ca374d82e))
* add MCP endpoint and scoped, encrypted remote access ([#191](https://github.com/charlesreffett/agentkeeper/issues/191)) ([3775ccf](https://github.com/charlesreffett/agentkeeper/commit/3775ccf421d3a977c6b89836a4ea46b467f53746))
* add per-turn diffs, review notes, and turn revert ([#190](https://github.com/charlesreffett/agentkeeper/issues/190)) ([564c23e](https://github.com/charlesreffett/agentkeeper/commit/564c23ec9abcb1183edf5d6e3397729168fab632))
* add session rail auto-open and plugin tabs ([#201](https://github.com/charlesreffett/agentkeeper/issues/201)) ([cee5850](https://github.com/charlesreffett/agentkeeper/commit/cee585004664306070e84c8777e262a5f152e7b9))
* approvals broker and command policy ([#184](https://github.com/charlesreffett/agentkeeper/issues/184)) ([0a06d69](https://github.com/charlesreffett/agentkeeper/commit/0a06d69ec1d6497e31db0bd084f24cf9f6f9ecb7))
* finalize task cleanup artifacts and recovery ([#189](https://github.com/charlesreffett/agentkeeper/issues/189)) ([48925ec](https://github.com/charlesreffett/agentkeeper/commit/48925ec02adce8b169ae6c88949912807414ad27))
* give each session its own resizable right panel ([#197](https://github.com/charlesreffett/agentkeeper/issues/197)) ([b02fc1d](https://github.com/charlesreffett/agentkeeper/commit/b02fc1d24e21d64613358841a444d0b7780c2af2))
* hand over tool activity and scale history on harness switch ([#192](https://github.com/charlesreffett/agentkeeper/issues/192)) ([6673f77](https://github.com/charlesreffett/agentkeeper/commit/6673f776f858b07478f8bb17490eb86b5d8df90d))
* **i18n:** add localization foundation ([#167](https://github.com/charlesreffett/agentkeeper/issues/167)) ([ed07a4a](https://github.com/charlesreffett/agentkeeper/commit/ed07a4a485b19716fc05b295c1f7b68ac60b449f))
* **i18n:** draft Russian and Ukrainian catalogs ([fbd79e3](https://github.com/charlesreffett/agentkeeper/commit/fbd79e3ee9d87f155e0cd4da8d3691d7ba974b04))
* **i18n:** French catalogs (fr, fr-CA) ([#181](https://github.com/charlesreffett/agentkeeper/issues/181)) ([02cbcbe](https://github.com/charlesreffett/agentkeeper/commit/02cbcbe4dd7da9a3aab30256e15491608dd126b5))
* **i18n:** Russian and Ukrainian catalogs ([#179](https://github.com/charlesreffett/agentkeeper/issues/179)) ([fbd79e3](https://github.com/charlesreffett/agentkeeper/commit/fbd79e3ee9d87f155e0cd4da8d3691d7ba974b04))
* **i18n:** session reply language (1b) ([#183](https://github.com/charlesreffett/agentkeeper/issues/183)) ([1852245](https://github.com/charlesreffett/agentkeeper/commit/18522454813ff3a5c5bca778305ae4c1f0ecf12c))
* **i18n:** ship British English overlay (2j) ([#178](https://github.com/charlesreffett/agentkeeper/issues/178)) ([3cd91c1](https://github.com/charlesreffett/agentkeeper/commit/3cd91c11add2c974a6a772ceb0ef70d38c657876))
* **i18n:** Spanish catalogs (es-ES, es-419) ([#180](https://github.com/charlesreffett/agentkeeper/issues/180)) ([c3bdb15](https://github.com/charlesreffett/agentkeeper/commit/c3bdb1500e1743ad31369ed3c8fbc6a9c05750ad))
* **i18n:** Spanish catalogs with Spain and Latin America overlays ([c3bdb15](https://github.com/charlesreffett/agentkeeper/commit/c3bdb1500e1743ad31369ed3c8fbc6a9c05750ad))
* open agents in the right panel beside the chat ([#200](https://github.com/charlesreffett/agentkeeper/issues/200)) ([e563c43](https://github.com/charlesreffett/agentkeeper/commit/e563c4345b71a8f3c5af75510b3873d36541c71c))
* open files in the right panel and link to them ([#198](https://github.com/charlesreffett/agentkeeper/issues/198)) ([219fa7b](https://github.com/charlesreffett/agentkeeper/commit/219fa7be36976b30d8da5b1b2995573838cca913))
* project actions (setup/dev/check/cleanup) with workspace trust ([#185](https://github.com/charlesreffett/agentkeeper/issues/185)) ([d58596b](https://github.com/charlesreffett/agentkeeper/commit/d58596b5bc56ce541eb454523e92e712ef36cc4d))
* render browser pages as webviews so app UI can layer over them ([#196](https://github.com/charlesreffett/agentkeeper/issues/196)) ([98add62](https://github.com/charlesreffett/agentkeeper/commit/98add628f2459442d352b7befb8254b8c44088d6))
* replace session context panel with a details popover ([#195](https://github.com/charlesreffett/agentkeeper/issues/195)) ([03d022d](https://github.com/charlesreffett/agentkeeper/commit/03d022ddb14df378304c82db678b03dd956c5a96))
* task completion cleanup ([#188](https://github.com/charlesreffett/agentkeeper/issues/188)) ([c97cd79](https://github.com/charlesreffett/agentkeeper/commit/c97cd79ce285447d87dff47f73236597ca285212))


### Bug Fixes

* connect Codex to session MCP tools ([#187](https://github.com/charlesreffett/agentkeeper/issues/187)) ([98fd7c9](https://github.com/charlesreffett/agentkeeper/commit/98fd7c922ceae3f5e29a1a4430d0b68f859cb755))
* **desktop:** rebuild SDK before dev and build ([#182](https://github.com/charlesreffett/agentkeeper/issues/182)) ([0f53749](https://github.com/charlesreffett/agentkeeper/commit/0f53749bce82d3e9b3d107dfd170917e8d0e36da))
* let planner runs start in a worktree ([#186](https://github.com/charlesreffett/agentkeeper/issues/186)) ([be14ca5](https://github.com/charlesreffett/agentkeeper/commit/be14ca515bf94322a71c98a29de59d2b4fb2ac01))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @agentkeeper/core bumped to 0.4.0
    * @agentkeeper/sdk bumped to 0.3.0

## [0.6.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.5.1...desktop-v0.6.0) (2026-12-13)


### Features

* add hover hints to composer controls ([#166](https://github.com/charlesreffett/agentkeeper/issues/166)) ([03f0eca](https://github.com/charlesreffett/agentkeeper/commit/03f0ecad9742c54de23708ab2b1bc89af0ccb4a7))
* **voice:** make desktop dictation always available ([#165](https://github.com/charlesreffett/agentkeeper/issues/165)) ([09042aa](https://github.com/charlesreffett/agentkeeper/commit/09042aa5539afe37d1f624b47eebbba91783054b))


### Bug Fixes

* **desktop:** layer update popover above composer ([#164](https://github.com/charlesreffett/agentkeeper/issues/164)) ([bebc19d](https://github.com/charlesreffett/agentkeeper/commit/bebc19d36c7cad3574311bafec782c9711ad2d1c))
* **settings:** persist model and voice selections ([#162](https://github.com/charlesreffett/agentkeeper/issues/162)) ([7dd1c08](https://github.com/charlesreffett/agentkeeper/commit/7dd1c08f380aa307bca7f923fd4f0c232921992a))

## [0.5.1](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.5.0...desktop-v0.5.1) (2026-12-12)


### Bug Fixes

* **voice:** spoken send after edits, mobile error reasons, Apple Speech disclosure ([#160](https://github.com/charlesreffett/agentkeeper/issues/160)) ([5813c3c](https://github.com/charlesreffett/agentkeeper/commit/5813c3cc1f02f652e4d18568ae5a7a33bd1e2e9d))

## [0.5.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.4.0...desktop-v0.5.0) (2026-12-12)


### Features

* preserve session context across harness switches ([#155](https://github.com/charlesreffett/agentkeeper/issues/155)) ([5aea9e1](https://github.com/charlesreffett/agentkeeper/commit/5aea9e1724e7ac6e7bf8b4fe1d0f0ea8cf9a5832))
* **voice:** dictation, read-aloud, and conversation mode on desktop and iOS ([#159](https://github.com/charlesreffett/agentkeeper/issues/159)) ([9b727af](https://github.com/charlesreffett/agentkeeper/commit/9b727afcad41711c35024b72d9d347c9be19dfba))


### Bug Fixes

* restore Codex turn activity when reopening a session ([#156](https://github.com/charlesreffett/agentkeeper/issues/156)) ([0fdca4c](https://github.com/charlesreffett/agentkeeper/commit/0fdca4c7937d97d2a9bb07a2573251049e7b6cd8))
* tolerate malformed paths and id-less Codex items on reload ([#158](https://github.com/charlesreffett/agentkeeper/issues/158)) ([421b9e0](https://github.com/charlesreffett/agentkeeper/commit/421b9e0214d0a71fdcb31d863a3cf25e870b5a60))

## [0.4.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.3.0...desktop-v0.4.0) (2026-12-12)


### Features

* add a usage view to the iOS companion ([#140](https://github.com/charlesreffett/agentkeeper/issues/140)) ([a461c8a](https://github.com/charlesreffett/agentkeeper/commit/a461c8a4ad0d2c8a7ee6804be91f47cbb97ff184))
* add desktop mid-turn steering ([#150](https://github.com/charlesreffett/agentkeeper/issues/150)) ([ee78899](https://github.com/charlesreffett/agentkeeper/commit/ee78899217442e4c74acf243c4c2160601aff072))
* add mobile mid-turn steering ([#143](https://github.com/charlesreffett/agentkeeper/issues/143)) ([9e2b4f3](https://github.com/charlesreffett/agentkeeper/commit/9e2b4f3816bcb440ce47204c00f18f3f51f4f7ca))
* auto-continue sessions when a plan usage limit resets ([#131](https://github.com/charlesreffett/agentkeeper/issues/131)) ([17b2a50](https://github.com/charlesreffett/agentkeeper/commit/17b2a50b7942fb9a73abf2139e9eb723527c3755))
* bound desktop SQLite migrations with schema checkpoints ([#146](https://github.com/charlesreffett/agentkeeper/issues/146)) ([428094f](https://github.com/charlesreffett/agentkeeper/commit/428094f3fe19051e9b45dc07528ad2bbe45492b2))
* check for and install harness CLI updates (desktop + iOS) ([#152](https://github.com/charlesreffett/agentkeeper/issues/152)) ([5dabd5b](https://github.com/charlesreffett/agentkeeper/commit/5dabd5b46044764ede97f21e39416cd291e432b4))
* choose the harness for new sessions from the iOS companion ([#136](https://github.com/charlesreffett/agentkeeper/issues/136)) ([c9a4109](https://github.com/charlesreffett/agentkeeper/commit/c9a41096f225fc41b7bf5bad58b5ce90455b8c21))
* configure mid-turn message delivery ([#151](https://github.com/charlesreffett/agentkeeper/issues/151)) ([56796cd](https://github.com/charlesreffett/agentkeeper/commit/56796cd34f5f4fd7977677bb8ea54242c579e2c3))
* drive the iOS companion from real session status ([#137](https://github.com/charlesreffett/agentkeeper/issues/137)) ([8bb54e5](https://github.com/charlesreffett/agentkeeper/commit/8bb54e5792b9277f7724582a13541d5138d98ddc))
* offer skills in the iOS composer's slash menu per harness ([#138](https://github.com/charlesreffett/agentkeeper/issues/138)) ([c1d0e72](https://github.com/charlesreffett/agentkeeper/commit/c1d0e7239bfc719b8518b45bfc691983aeef9c58))
* pick harness, model, or agency inline when starting a plan ([#145](https://github.com/charlesreffett/agentkeeper/issues/145)) ([7107a3f](https://github.com/charlesreffett/agentkeeper/commit/7107a3f464a7639a5a8bd018bfd598b2f83c29a5))
* show and manage the message queue in the iOS companion ([#134](https://github.com/charlesreffett/agentkeeper/issues/134)) ([6adbd15](https://github.com/charlesreffett/agentkeeper/commit/6adbd15f436ca3611f4b1257377c43e35eedab78))
* show plan progress in the iOS companion ([#141](https://github.com/charlesreffett/agentkeeper/issues/141)) ([3a90a58](https://github.com/charlesreffett/agentkeeper/commit/3a90a585bfdd809540e216ef4023281ab1caca79))
* show tool activity in the iOS companion transcript ([#139](https://github.com/charlesreffett/agentkeeper/issues/139)) ([557dd33](https://github.com/charlesreffett/agentkeeper/commit/557dd333bd9ba33c52c97f9ede6143c029d947c3))
* source models, effort, and permission modes from each harness ([#153](https://github.com/charlesreffett/agentkeeper/issues/153)) ([2a9ac07](https://github.com/charlesreffett/agentkeeper/commit/2a9ac0780678a2bb7b4811cc658acb7502ed9a26))
* surface usage-limit holds in the iOS companion ([#135](https://github.com/charlesreffett/agentkeeper/issues/135)) ([ab59131](https://github.com/charlesreffett/agentkeeper/commit/ab5913171f6806aa7cac9aae8145193df028b396))
* switch harnesses and models in desktop solo sessions ([#154](https://github.com/charlesreffett/agentkeeper/issues/154)) ([6c5e245](https://github.com/charlesreffett/agentkeeper/commit/6c5e245bacb8f15748e2ab9451b4d27e876b1694))
* visible message queue while a run is in progress ([#129](https://github.com/charlesreffett/agentkeeper/issues/129)) ([b9c0745](https://github.com/charlesreffett/agentkeeper/commit/b9c074558e11812a46000614b4ffa1a6b241fd2f))


### Bug Fixes

* **codex:** preserve image attachments ([#142](https://github.com/charlesreffett/agentkeeper/issues/142)) ([c55bb02](https://github.com/charlesreffett/agentkeeper/commit/c55bb02a11aedba7cd9b6f653ff0bcefd4880239))
* **codex:** preserve prompts with image attachments ([#149](https://github.com/charlesreffett/agentkeeper/issues/149)) ([8678ddd](https://github.com/charlesreffett/agentkeeper/commit/8678ddd2ca70a70f2f6af4a3ff26d8e3e69caf33))
* keep resumed turns alive past the orphan-task notification result ([#148](https://github.com/charlesreffett/agentkeeper/issues/148)) ([0f3f5dd](https://github.com/charlesreffett/agentkeeper/commit/0f3f5dd53fa5e33b02f7e6c1de6e0b75ed243317))
* read plan limits live from the harness and hide harnesses without them ([#147](https://github.com/charlesreffett/agentkeeper/issues/147)) ([6005457](https://github.com/charlesreffett/agentkeeper/commit/6005457f0b6de4f14c495ca063410af8d436d191))
* report the running app version from the mobile health endpoint ([#133](https://github.com/charlesreffett/agentkeeper/issues/133)) ([5ddb401](https://github.com/charlesreffett/agentkeeper/commit/5ddb4016740e30647ba6757682352d22f3d3dca9))
* resume agency roles on their own harness ([#144](https://github.com/charlesreffett/agentkeeper/issues/144)) ([f6b85bd](https://github.com/charlesreffett/agentkeeper/commit/f6b85bd869d76221a9e5426e341c2a116aa3519b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @agentkeeper/core bumped to 0.3.0

## [0.3.0](https://github.com/charlesreffett/agentkeeper/compare/desktop-v0.2.0...desktop-v0.3.0) (2026-12-10)


### Features

* [@file](https://github.com/file) mentions and source labels in the composer ([#126](https://github.com/charlesreffett/agentkeeper/issues/126)) ([0e80cd4](https://github.com/charlesreffett/agentkeeper/commit/0e80cd407b4034888fac16921f83329d5d46c203))
* add bulk skill removal and right-click context menus ([#123](https://github.com/charlesreffett/agentkeeper/issues/123)) ([8729eb5](https://github.com/charlesreffett/agentkeeper/commit/8729eb5ab89ef5dfdb2737d6fd0dbb669be0b967))
* add Grok usage and Grok/Cursor sign-in status ([#121](https://github.com/charlesreffett/agentkeeper/issues/121)) ([fad5144](https://github.com/charlesreffett/agentkeeper/commit/fad5144b20ca63fd4b72f7b71a282c0e712637a3))
* add harness-backed composer predictions ([#128](https://github.com/charlesreffett/agentkeeper/issues/128)) ([bb63ee7](https://github.com/charlesreffett/agentkeeper/commit/bb63ee7ba04aa2d187856dca790479b507df3370))
* add multi-harness managed commands ([#101](https://github.com/charlesreffett/agentkeeper/issues/101)) ([a891c46](https://github.com/charlesreffett/agentkeeper/commit/a891c46639e8951457953ae7379c9edc6341f382))
* add plan briefs, multi-job plans, progress reports, and push review ([#115](https://github.com/charlesreffett/agentkeeper/issues/115)) ([217fe31](https://github.com/charlesreffett/agentkeeper/commit/217fe315ec804134c46e987f1ba2550f7107395d))
* Codex-style transcript activity rows and quiet thinking ([#125](https://github.com/charlesreffett/agentkeeper/issues/125)) ([e56eb32](https://github.com/charlesreffett/agentkeeper/commit/e56eb32b17501c519fac32ea60b3c0ec8db347ad))
* group skills view by namespace ([#116](https://github.com/charlesreffett/agentkeeper/issues/116)) ([909f314](https://github.com/charlesreffett/agentkeeper/commit/909f3145ea6183bce6e9563d8a6208abe7925ca5))
* invoke skills from the composer per harness ([#124](https://github.com/charlesreffett/agentkeeper/issues/124)) ([d617a8d](https://github.com/charlesreffett/agentkeeper/commit/d617a8d8b52c494d217bd82e1da78b876b39c0bc))
* multi harness managed commands ([#104](https://github.com/charlesreffett/agentkeeper/issues/104)) ([be1155b](https://github.com/charlesreffett/agentkeeper/commit/be1155ba0b02868701c269afdb3af2218cc72e0a))
* native textarea autosize ([#106](https://github.com/charlesreffett/agentkeeper/issues/106)) ([8f9e21a](https://github.com/charlesreffett/agentkeeper/commit/8f9e21a27c1be431612eee4a3bbe0031cb81a55c))
* remove CLI requirements from work item plugins ([#103](https://github.com/charlesreffett/agentkeeper/issues/103)) ([bea3d0e](https://github.com/charlesreffett/agentkeeper/commit/bea3d0ec600f48f232aec7a0ca619537436460f1))
* replace Monitor and Stats with a cross-harness Usage view ([#118](https://github.com/charlesreffett/agentkeeper/issues/118)) ([9a4a29f](https://github.com/charlesreffett/agentkeeper/commit/9a4a29f3e30b7d7d9e4f5364be02045f55ff3486))
* theme engine, Appearance editor, and themed plugins ([#113](https://github.com/charlesreffett/agentkeeper/issues/113)) ([b7e1166](https://github.com/charlesreffett/agentkeeper/commit/b7e1166782eb191be0ae9e16f53a750449b58a0b))
* theme extras — syntax colors, translucent sidebar, cursors, OS contrast ([#114](https://github.com/charlesreffett/agentkeeper/issues/114)) ([cf47058](https://github.com/charlesreffett/agentkeeper/commit/cf47058e92e756e9b324dc18067ee931ef90fbde))


### Bug Fixes

* close composer mention review gaps ([#127](https://github.com/charlesreffett/agentkeeper/issues/127)) ([9810d79](https://github.com/charlesreffett/agentkeeper/commit/9810d7919273e26f11f741743935bc6918873f96))
* deliver prompts and resume correctly for Cursor/Grok sessions ([#110](https://github.com/charlesreffett/agentkeeper/issues/110)) ([3fc2fa2](https://github.com/charlesreffett/agentkeeper/commit/3fc2fa208fec372a7c93ae1d47766333ebaf067a))
* don't play completion chime when sending to a dormant session ([#107](https://github.com/charlesreffett/agentkeeper/issues/107)) ([9b3a0e3](https://github.com/charlesreffett/agentkeeper/commit/9b3a0e3006ee7a283a5890c914a4e0e0c920c927))
* hide unstarted drafts from the session list ([#109](https://github.com/charlesreffett/agentkeeper/issues/109)) ([b5b0980](https://github.com/charlesreffett/agentkeeper/commit/b5b0980ec4cba5062047b40de104f26141be48f4))
* keep usage scans responsive and clarify cost estimates ([#122](https://github.com/charlesreffett/agentkeeper/issues/122)) ([fc51743](https://github.com/charlesreffett/agentkeeper/commit/fc51743e677602d790762996046a40bd291a0578))
* let inactive sessions accept messages after restart ([#108](https://github.com/charlesreffett/agentkeeper/issues/108)) ([4111e8a](https://github.com/charlesreffett/agentkeeper/commit/4111e8a18e21d5b0a58aba6c12da187dc6d28f92))
* make harness reconnects resilient across harnesses ([#119](https://github.com/charlesreffett/agentkeeper/issues/119)) ([c7a0370](https://github.com/charlesreffett/agentkeeper/commit/c7a0370d15f3723924ddef6cf51ee8f49f5f60b9))
* restore session history after restart for every harness ([#111](https://github.com/charlesreffett/agentkeeper/issues/111)) ([5f31413](https://github.com/charlesreffett/agentkeeper/commit/5f31413754753bb8a5f188e51708978815b26ad8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @agentkeeper/core bumped to 0.2.0
    * @agentkeeper/sdk bumped to 0.2.0

## [0.2.0](https://github.com/agentkeeper-ai/agentkeeper/compare/desktop-v0.1.0...desktop-v0.2.0) (2026-09-10)


### Features

* add adapter-driven harness authentication ([#65](https://github.com/agentkeeper-ai/agentkeeper/issues/65)) ([1119a8e](https://github.com/agentkeeper-ai/agentkeeper/commit/1119a8e1315d2229571aecd2e81c484deb598b80))
* add branded application icons ([#63](https://github.com/agentkeeper-ai/agentkeeper/issues/63)) ([2c843c5](https://github.com/agentkeeper-ai/agentkeeper/commit/2c843c5b860f3f1168be0f0fd111bc663ba70749))
* add Codex Cursor and Grok harnesses ([#59](https://github.com/agentkeeper-ai/agentkeeper/issues/59)) ([4b2bba8](https://github.com/agentkeeper-ai/agentkeeper/commit/4b2bba8ed43b2e5aeaca3adb5eea94d8e6a2061d))
* add configurable notification sound setting ([eb03683](https://github.com/agentkeeper-ai/agentkeeper/commit/eb03683e4302e6fa589dc597ee6f7775784f4df7))
* add embedded terminal panel with node-pty and xterm ([38969a3](https://github.com/agentkeeper-ai/agentkeeper/commit/38969a329c83ac7543de25d9ff0df63d08053e02))
* add floating edges and keyboard-driven role deletion to agency graph ([89d6fff](https://github.com/agentkeeper-ai/agentkeeper/commit/89d6fff1d5bdc727c0246be86965a263c1287253))
* add gitDiffStat IPC for worktree diff stats ([17b8ad8](https://github.com/agentkeeper-ai/agentkeeper/commit/17b8ad8c8d1e25c3272c6bda53914a750b8d9f66))
* add global Sessions view with per-session charts and stats ([ba7d4c5](https://github.com/agentkeeper-ai/agentkeeper/commit/ba7d4c5209c048420564e6b0f743ff76baa83584))
* Add harness-aware model selection for roles ([#52](https://github.com/agentkeeper-ai/agentkeeper/issues/52)) ([e63790c](https://github.com/agentkeeper-ai/agentkeeper/commit/e63790c0ac3a7a8727b651f9066a588cfcd22d49))
* add NewPlanModal component for planner ([cb8b82f](https://github.com/agentkeeper-ai/agentkeeper/commit/cb8b82f3c5664d1a3b9d3c9a1d0c96b370bfacbf))
* add per-token-type fields to DayTotal cost summary ([54ff1ae](https://github.com/agentkeeper-ai/agentkeeper/commit/54ff1ae600bebeece9c508d9d6dec143e0d5bcda))
* add Planner feature with IPC, views, and Jira plan export ([ee8651e](https://github.com/agentkeeper-ai/agentkeeper/commit/ee8651ea402efd0b0e04f9c53c1b11328300ca07))
* add pricing module for token cost calculation ([6763e70](https://github.com/agentkeeper-ai/agentkeeper/commit/6763e706168911c4850ba27644b662874955c583))
* add session manager ([#80](https://github.com/agentkeeper-ai/agentkeeper/issues/80)) ([82d9566](https://github.com/agentkeeper-ai/agentkeeper/commit/82d95664176aa3c544c7499c533cf69da2a20c00))
* add shadcn-vue sidebar primitives and theme tokens ([892f1bd](https://github.com/agentkeeper-ai/agentkeeper/commit/892f1bd9cfcaaccf0f81d084b6ed02ec18b830fa))
* add two-phase AKP install API with permission review ([3e85a2b](https://github.com/agentkeeper-ai/agentkeeper/commit/3e85a2b51e060c4ec4667b88dc0506edea1420f5))
* add verbosity filtering and gap pills to transcript view ([7c9b861](https://github.com/agentkeeper-ai/agentkeeper/commit/7c9b8617d97183c9487b1dd20f3b45aec98ac4a1))
* add vue-sonner toast notification infrastructure ([ff22501](https://github.com/agentkeeper-ai/agentkeeper/commit/ff22501b074ec154df6cd6b84e6aab497d155f94))
* add working light/dark theme toggle ([a387019](https://github.com/agentkeeper-ai/agentkeeper/commit/a3870193c12acaf2b40fc5a409bb9ad97c77de23))
* agencies graph UI — always-editable panel, any-to-any node indicator, clickable connection flows ([81f0c96](https://github.com/agentkeeper-ai/agentkeeper/commit/81f0c96296b496aeb53510a8db8e5dd6e88d8edf))
* **agencies:** graph toolbar, legend, and add-role panel ([2d49dcc](https://github.com/agentkeeper-ai/agentkeeper/commit/2d49dcc585e26c4a27745ffd65e86e5fb7528f40))
* **agencies:** persist node positions in graph layout ([054be31](https://github.com/agentkeeper-ai/agentkeeper/commit/054be31b31ed82275d9903ca4721afc34c3c0e78))
* **agencies:** redesign canvas role nodes with icon avatar and role metadata ([31770c2](https://github.com/agentkeeper-ai/agentkeeper/commit/31770c271060d0d509d78928f48b843b9f7c4e76))
* **agencies:** redesign RoleInAgencyPanel to match mockup ([d34dbeb](https://github.com/agentkeeper-ai/agentkeeper/commit/d34dbebdfb851a5d320df9b06e403843315c0f3b))
* agency detail always-editable + connection badge navigation ([ff7f41f](https://github.com/agentkeeper-ai/agentkeeper/commit/ff7f41ff8bc9862178f3a928af5a979ee3857b28))
* agency elastic instances UI ([#56](https://github.com/agentkeeper-ai/agentkeeper/issues/56)) ([b0914c1](https://github.com/agentkeeper-ai/agentkeeper/commit/b0914c1c216f22103c895fcb143b1d31f0a9e3e2))
* agency elastic scaling ([#48](https://github.com/agentkeeper-ai/agentkeeper/issues/48)) ([f60b8d0](https://github.com/agentkeeper-ai/agentkeeper/commit/f60b8d0e6c4602407c9b51475af9ca2690a429d2))
* agency instance lifecycle ([#49](https://github.com/agentkeeper-ai/agentkeeper/issues/49)) ([9360946](https://github.com/agentkeeper-ai/agentkeeper/commit/93609465fa77b06d46a8145f624e435f7ec87985))
* **agency:** Floating fan-out edges with shared bezier geometry ([#37](https://github.com/agentkeeper-ai/agentkeeper/issues/37)) ([82c62cd](https://github.com/agentkeeper-ai/agentkeeper/commit/82c62cd6d69d5da973102e5391438348c7c5d3db))
* app shell with right panel and git commit UI ([8750556](https://github.com/agentkeeper-ai/agentkeeper/commit/8750556b82aa58e5310adc5e2fae338010b28fd8))
* **auth:** unified Claude auth gate — resolveClaudeAuth + useClaudeAuth composable ([4b2975b](https://github.com/agentkeeper-ai/agentkeeper/commit/4b2975b947cc8c64d3d429908340d1c78065425b))
* **commit:** show commits-created count as sonner toast ([e2d3502](https://github.com/agentkeeper-ai/agentkeeper/commit/e2d350257e168a5772f2d85ac2cc427878efd4cb))
* **commit:** show full file path on hover ([458d5e2](https://github.com/agentkeeper-ai/agentkeeper/commit/458d5e29c243d0ede2bfa9128b98ebbbb4ee22f2))
* companion mobile app ([#1](https://github.com/agentkeeper-ai/agentkeeper/issues/1)) ([7f9fe25](https://github.com/agentkeeper-ai/agentkeeper/commit/7f9fe259685c6c66212e7fcccd52b01c102db089))
* **context-panel:** show plan progress and steps in session context bar ([1d8f60c](https://github.com/agentkeeper-ai/agentkeeper/commit/1d8f60cbf97733f077b6fdffbe1f28e417c5476b))
* core migration system ([#72](https://github.com/agentkeeper-ai/agentkeeper/issues/72)) ([1ad3def](https://github.com/agentkeeper-ai/agentkeeper/commit/1ad3def916deb4b6a79c0fab69923d466843f372))
* **db:** add plans SQLite migration and JSON import script ([c4812e4](https://github.com/agentkeeper-ai/agentkeeper/commit/c4812e44ac20bc712f66acb26412edd0e27df1d6))
* **db:** add plugin_storage and plugin_registry tables; SQLite KV store ([b33d97d](https://github.com/agentkeeper-ai/agentkeeper/commit/b33d97db49d74222975b8f744801f8abaa1c6bd0))
* **desktop:** paginate project sessions ([#91](https://github.com/agentkeeper-ai/agentkeeper/issues/91)) ([42e6d7c](https://github.com/agentkeeper-ai/agentkeeper/commit/42e6d7c5b135a05fc436599c0364a504ed2b12ec))
* **desktop:** support pasting images from clipboard in chat input ([546bf06](https://github.com/agentkeeper-ai/agentkeeper/commit/546bf066efe8b634f5ae8ba23c65937e1419cc89))
* enforce instance-level flow routing and expand agency graph ([2b19a7d](https://github.com/agentkeeper-ai/agentkeeper/commit/2b19a7df10d0a27af8fb739bdbbe28d17c21869d))
* **file-tree:** git status color coding, always show hidden files ([88a9bf2](https://github.com/agentkeeper-ai/agentkeeper/commit/88a9bf21ee3c4bc45fae959f9825f902fa83aa42))
* **file-tree:** show hidden files, keep .git excluded ([186e140](https://github.com/agentkeeper-ai/agentkeeper/commit/186e1407378dd978d4b93ac1fb2473188c4f2b58))
* **file-tree:** toggle to show/hide hidden files, default off ([05c3214](https://github.com/agentkeeper-ai/agentkeeper/commit/05c3214d189d36547a88529e87875d25a7afc90b))
* **git:** branch switcher in header ([#7](https://github.com/agentkeeper-ai/agentkeeper/issues/7)) ([676576b](https://github.com/agentkeeper-ai/agentkeeper/commit/676576b22893f924764421c7f26db982762780fe))
* **git:** gate branch switcher on git repo detection ([#35](https://github.com/agentkeeper-ai/agentkeeper/issues/35)) ([ef185fa](https://github.com/agentkeeper-ai/agentkeeper/commit/ef185fa059a012dc19c5b98d0ec16f21d266d05e))
* **github:** add refresh button to PR conversations view ([3314aaf](https://github.com/agentkeeper-ai/agentkeeper/commit/3314aaf6d65ffb5597105d9b5cc032c152cc73f2))
* **github:** add Send to Claude buttons on PR conversations ([a57f285](https://github.com/agentkeeper-ai/agentkeeper/commit/a57f285b6911d1e97f890250e7fbe61fb862d240))
* **git:** restore branch switcher into the ScopeBar ([#34](https://github.com/agentkeeper-ai/agentkeeper/issues/34)) ([6248609](https://github.com/agentkeeper-ai/agentkeeper/commit/6248609292156fff3e5a3bcd62f0bd6c415b914c))
* **graph:** 4-way connection handles with direction-aware smoothstep routing ([be76907](https://github.com/agentkeeper-ai/agentkeeper/commit/be7690760cee5627850718d1eefc98ac1184af1c))
* **graph:** edge reconnection by dragging existing endpoints ([e4d3bd4](https://github.com/agentkeeper-ai/agentkeeper/commit/e4d3bd4c9b58b55b5d187d0f90965de7f495de47))
* **graph:** store explicit handle IDs and redirect back-side connections ([8862ce3](https://github.com/agentkeeper-ai/agentkeeper/commit/8862ce3184220b023f9ae1dbafb72e5edf622d63))
* **harness:** add OpenCode harness adapter and register in registry ([#16](https://github.com/agentkeeper-ai/agentkeeper/issues/16)) ([76e400e](https://github.com/agentkeeper-ai/agentkeeper/commit/76e400ebbbf6231dda9b7a82f6a4429de0c824fa))
* **harness:** auth/availability diagnostics with actionable reasons ([#41](https://github.com/agentkeeper-ai/agentkeeper/issues/41)) ([28f23ec](https://github.com/agentkeeper-ai/agentkeeper/commit/28f23ecdf89e6020cf81dbdf415ec0c963db3bd1))
* **harness:** configurable binary resolution for claude + opencode ([9f4fbc2](https://github.com/agentkeeper-ai/agentkeeper/commit/9f4fbc2bfed700bb8f55229e7ddf056d4f052532))
* **harness:** expose provider metadata and enrich model descriptions ([#43](https://github.com/agentkeeper-ai/agentkeeper/issues/43)) ([b8c7203](https://github.com/agentkeeper-ai/agentkeeper/commit/b8c7203bdb3bc0fd307004a1f94eb191df4a673c))
* **harness:** harness bin config ([#40](https://github.com/agentkeeper-ai/agentkeeper/issues/40)) ([9f4fbc2](https://github.com/agentkeeper-ai/agentkeeper/commit/9f4fbc2bfed700bb8f55229e7ddf056d4f052532))
* **harness:** harness-aware auth copy and model picker in settings ([#45](https://github.com/agentkeeper-ai/agentkeeper/issues/45)) ([3aacdb3](https://github.com/agentkeeper-ai/agentkeeper/commit/3aacdb391120d075547e7caffd0a7068010ad797))
* **harness:** opencode commands and skills integration ([#42](https://github.com/agentkeeper-ai/agentkeeper/issues/42)) ([9b9ae6a](https://github.com/agentkeeper-ai/agentkeeper/commit/9b9ae6ade02bd1f1d6aedfb2d2661845b4b8e436))
* **harness:** read opencode transcripts from its SQLite store ([#50](https://github.com/agentkeeper-ai/agentkeeper/issues/50)) ([6716d7f](https://github.com/agentkeeper-ai/agentkeeper/commit/6716d7fe39275f41c5c725bd060bfe8d491ebf27))
* **harness:** remember last-used model per harness ([#44](https://github.com/agentkeeper-ai/agentkeeper/issues/44)) ([ea11af3](https://github.com/agentkeeper-ai/agentkeeper/commit/ea11af30119b7802d9e13ec58e90fe5d5a07fac8))
* **header:** add branch dropdown with pull, commit, and new-branch actions ([e9a0746](https://github.com/agentkeeper-ai/agentkeeper/commit/e9a07460b783857e30e1a7c3741f6059db7c2722))
* **header:** live-watch git HEAD for branch changes ([a8fd798](https://github.com/agentkeeper-ai/agentkeeper/commit/a8fd798a3fa66ace7961aaf6730a1e530613a242))
* **input:** add image thumbnail previews with lightbox carousel ([fb6943a](https://github.com/agentkeeper-ai/agentkeeper/commit/fb6943a6ebfdd6c8c23288f4125815249dacdf64))
* **ipc:** expose plugin management API to renderer ([a1e6e36](https://github.com/agentkeeper-ai/agentkeeper/commit/a1e6e360709f51b30403c24ad421daafbbeb62fd))
* **jira:** multi-board support + project auto-targeting via key mappings ([f53a69a](https://github.com/agentkeeper-ai/agentkeeper/commit/f53a69aecb6b53234ed194e0c4d19c20943afcc2))
* **jira:** project key dropdown from CLI + config-driven boards sidebar ([4bb2c93](https://github.com/agentkeeper-ai/agentkeeper/commit/4bb2c93760801ba28583800ef53954f9129e670a))
* live-reload commands when Claude Code plugins change on disk ([30a27b5](https://github.com/agentkeeper-ai/agentkeeper/commit/30a27b5cc08e53b47f21faa71258886cf399b2e0))
* **main:** add dev mode with file watching and CLI socket ([92fb427](https://github.com/agentkeeper-ai/agentkeeper/commit/92fb427195aabab5e7529a486b122b354858a850))
* **main:** add manifest-driven plugin loader with activation_events ([5a9c927](https://github.com/agentkeeper-ai/agentkeeper/commit/5a9c9279eac8137dc16d1cee4039aa8863ba520d))
* **main:** add per-plugin network proxy with allowlist enforcement ([a0732a6](https://github.com/agentkeeper-ai/agentkeeper/commit/a0732a648b7da55f2b405a4998d40a99f29ba552))
* **main:** add plugin install/update/uninstall/enable/disable pipeline ([192e89d](https://github.com/agentkeeper-ai/agentkeeper/commit/192e89ded2c3716cbc3fc22590c577b5677a1d6c))
* **main:** add PluginHost class for utilityProcess lifecycle management ([08d5fdb](https://github.com/agentkeeper-ai/agentkeeper/commit/08d5fdb76a894d3b14d378e382468025096dc5ec))
* manage skills across harnesses ([#79](https://github.com/agentkeeper-ai/agentkeeper/issues/79)) ([0439c8d](https://github.com/agentkeeper-ai/agentkeeper/commit/0439c8da58f11f2ff84ae2d95e690c63533d2ab0))
* MCP server integration — register, toggle, and inject external MCP servers per session ([d793337](https://github.com/agentkeeper-ai/agentkeeper/commit/d793337720a521cf1a78a9a3ffec2eaba6e44ea3))
* merge plugin-arch-overhaul into main ([84e27e7](https://github.com/agentkeeper-ai/agentkeeper/commit/84e27e7d31829cf301dbec27665baa500a15af2b))
* migrate app shell to collapsible shadcn-vue sidebar ([7621a2a](https://github.com/agentkeeper-ai/agentkeeper/commit/7621a2a93786a061898efb672a50193779df0fe1))
* migrate application icons to Iconify ([#60](https://github.com/agentkeeper-ai/agentkeeper/issues/60)) ([5829889](https://github.com/agentkeeper-ai/agentkeeper/commit/5829889908797f4bb413ba84330ce97a0f71b46c))
* migrate pricing storage from file cache to SQLite ([8422e6e](https://github.com/agentkeeper-ai/agentkeeper/commit/8422e6e7b4ca4229d8a34498ebb30865fb972702))
* **mobile:** Mobile drafts and delete ([#10](https://github.com/agentkeeper-ai/agentkeeper/issues/10)) ([eb54f97](https://github.com/agentkeeper-ai/agentkeeper/commit/eb54f97caf8c2800ed1d248f460764017b5bbeee))
* **mobile:** unified composer drawer, image transcripts, synced slash commands ([#13](https://github.com/agentkeeper-ai/agentkeeper/issues/13)) ([663c2e8](https://github.com/agentkeeper-ai/agentkeeper/commit/663c2e87757f49e20003bd1a0b2bfab993771d7e))
* **models:** add Fable 5 to selectable model list ([#4](https://github.com/agentkeeper-ai/agentkeeper/issues/4)) ([bea20ec](https://github.com/agentkeeper-ai/agentkeeper/commit/bea20ec562186133b40325db822615cabf39168e))
* **models:** runtime model catalog, custom picker, resolved labels ([#17](https://github.com/agentkeeper-ai/agentkeeper/issues/17)) ([3be9369](https://github.com/agentkeeper-ai/agentkeeper/commit/3be93698afd7d0b42ab04a49a38b0f56f99c9b4d))
* move project management from sidebar to app header ([bfefe46](https://github.com/agentkeeper-ai/agentkeeper/commit/bfefe461f09e83389647eb0c0b88d5a1b9c229fb))
* **nav:** promote agencies, roles, skills, commands, settings to sidebar pages ([c95da3e](https://github.com/agentkeeper-ai/agentkeeper/commit/c95da3e752c34bb725a275f4e6e8ac60c3e78880))
* normalize harness model catalogs ([#58](https://github.com/agentkeeper-ai/agentkeeper/issues/58)) ([c8f4c42](https://github.com/agentkeeper-ai/agentkeeper/commit/c8f4c425cd968e55d79cd381811c180ed68a5def))
* **notifications:** session completion notifications ([eedbb56](https://github.com/agentkeeper-ai/agentkeeper/commit/eedbb564dad15bc9f165926f096ded97a373ab5c))
* opencode multiturn ([#38](https://github.com/agentkeeper-ai/agentkeeper/issues/38)) ([78c1b56](https://github.com/agentkeeper-ai/agentkeeper/commit/78c1b565a5bae15761ea3ca47e816a446638b18b))
* **opencode:** support agency sessions ([#51](https://github.com/agentkeeper-ai/agentkeeper/issues/51)) ([a7f953d](https://github.com/agentkeeper-ai/agentkeeper/commit/a7f953db772be72f65aa6f4efa05ec6167cd863b))
* **orchestrator:** add send_messages batch tool for parallel peer dispatch ([#14](https://github.com/agentkeeper-ai/agentkeeper/issues/14)) ([8378c0c](https://github.com/agentkeeper-ai/agentkeeper/commit/8378c0c28d241b7b8a3759f02ea865351542500a))
* **orchestrator:** migrate plan tools to UUIDs and add atomic step updates ([915b45c](https://github.com/agentkeeper-ai/agentkeeper/commit/915b45cbb7961a213523989d82c6c72cb67e3177))
* **orchestrator:** parallel developer instances with role slots ([d44fb68](https://github.com/agentkeeper-ai/agentkeeper/commit/d44fb6843bec0281067314eb398b1f64eb79d7fe))
* **orchestrator:** update session planState on plan creation ([4368b87](https://github.com/agentkeeper-ai/agentkeeper/commit/4368b8769094dbad393aecdb9191b1b74d58b01a))
* **planner:** inline-edit plan prompt ([e83382d](https://github.com/agentkeeper-ai/agentkeeper/commit/e83382de21753732e37125ac2eaa04e878639bdf))
* **planner:** refresh provider work items ([#93](https://github.com/agentkeeper-ai/agentkeeper/issues/93)) ([da885e9](https://github.com/agentkeeper-ai/agentkeeper/commit/da885e942a0d9e23bff996220480e51dde846727))
* **planner:** resume interrupted plan sessions ([7897d69](https://github.com/agentkeeper-ai/agentkeeper/commit/7897d6972bddc9f6561fd1a27faab9351899f6cd))
* **planner:** run plan with agency ([e0ca4e5](https://github.com/agentkeeper-ai/agentkeeper/commit/e0ca4e548dd2b9794840f3d96edb6845b9fbe23d))
* **planner:** wire Start all steps button in PlannerDetailView ([44ad7bc](https://github.com/agentkeeper-ai/agentkeeper/commit/44ad7bc102767358f0d88ed3c40e8cff54fe8ca1))
* plugin boundary ([#73](https://github.com/agentkeeper-ai/agentkeeper/issues/73)) ([7362ca7](https://github.com/agentkeeper-ai/agentkeeper/commit/7362ca7cbecbf49e9f1708813b07aecf01d23408))
* plugin provider contracts ([#92](https://github.com/agentkeeper-ai/agentkeeper/issues/92)) ([2542ad0](https://github.com/agentkeeper-ai/agentkeeper/commit/2542ad0580aaf8ba3c7855043ed1038d9ba82a86))
* **plugin:** plugin developer mode ([#98](https://github.com/agentkeeper-ai/agentkeeper/issues/98)) ([f89642f](https://github.com/agentkeeper-ai/agentkeeper/commit/f89642f1e8d692dc02755c96b0f7ac0c64042074))
* **plugin:** plugin UI route contract ([#97](https://github.com/agentkeeper-ai/agentkeeper/issues/97)) ([7e8c5c0](https://github.com/agentkeeper-ai/agentkeeper/commit/7e8c5c04b4c4d64b8b3f0e26fe000d5e3965cc5e))
* **plugin:** publishable plugin sdk ([#95](https://github.com/agentkeeper-ai/agentkeeper/issues/95)) ([5b32ab3](https://github.com/agentkeeper-ai/agentkeeper/commit/5b32ab3712f51d4d90ac76b56d4805f53bbd2245))
* poll linked plan status in ContextPanel while running ([212af30](https://github.com/agentkeeper-ai/agentkeeper/commit/212af30cdf5eecad044c75b6c50856f6f1a3481d))
* production release pipeline ([#61](https://github.com/agentkeeper-ai/agentkeeper/issues/61)) ([26331c4](https://github.com/agentkeeper-ai/agentkeeper/commit/26331c4dff2a16228c572d2909050b1a0e135f0b))
* project action hover menu ([#55](https://github.com/agentkeeper-ai/agentkeeper/issues/55)) ([0f1b531](https://github.com/agentkeeper-ai/agentkeeper/commit/0f1b5313ca32ddeb8c9fc6c1dceef84f2899259a))
* **projects:** add createProject mutation and NewProjectDialog ([f44c79e](https://github.com/agentkeeper-ai/agentkeeper/commit/f44c79e559386d2d9d0c28751d44acf57a6edb64))
* **projects:** add projects:create IPC channel ([79231a2](https://github.com/agentkeeper-ai/agentkeeper/commit/79231a2e8ec7a72e161556cfcd46a410be8847a1))
* **projects:** remove and rename from sidebar context menu ([2c3140e](https://github.com/agentkeeper-ai/agentkeeper/commit/2c3140e05b0c0876d0ab1f0c2adbd911eaf9351a))
* **projects:** wire NewProjectDialog into AppHeader ([9f610b6](https://github.com/agentkeeper-ai/agentkeeper/commit/9f610b630a251dcce0ae72ad0cbb4f8a076f6a88))
* reclassify sub-agent injected prompt as delegated-task event ([7e280d1](https://github.com/agentkeeper-ai/agentkeeper/commit/7e280d165485a29b24fd1cac030108311f34fc70))
* redesign new agency modal with role transfer UI ([40b903e](https://github.com/agentkeeper-ai/agentkeeper/commit/40b903ec0078fe4ffb0aab4cc6760dc54b369851))
* redesign PluginsView with two-step install dialog and permission UI ([c6ec6cc](https://github.com/agentkeeper-ai/agentkeeper/commit/c6ec6cc937f031f1ff5759d067b1552df761396b))
* redesign settings navigation ([#66](https://github.com/agentkeeper-ai/agentkeeper/issues/66)) ([a093cf1](https://github.com/agentkeeper-ai/agentkeeper/commit/a093cf1acd36a21d288913acce4cfd1b68fd2165))
* remove session refs from plans on session delete ([916025e](https://github.com/agentkeeper-ai/agentkeeper/commit/916025e1610ac98bb2aaff27bb42e7398bda7e1f))
* **renderer:** add /plugins route with management UI ([0ee55b2](https://github.com/agentkeeper-ai/agentkeeper/commit/0ee55b2fa34261ed678eda13243bacc2cad5d46f))
* **renderer:** install and wire TanStack Query infrastructure ([d9295a1](https://github.com/agentkeeper-ai/agentkeeper/commit/d9295a1b5d77dc37af520bfeaee1d03c429ab786))
* **renderer:** prime TSQ cache for session stats and daily costs at startup ([5c6c323](https://github.com/agentkeeper-ai/agentkeeper/commit/5c6c3230fe67419846d975e5db9fb79603966688))
* **renderer:** replace agenciesStore and rolesDataStore with TSQ composables ([bf111c5](https://github.com/agentkeeper-ai/agentkeeper/commit/bf111c534ad8303f1cfee8cf06245661732505df))
* **renderer:** replace pricingStore and appSettingsStore with TSQ composables ([c5c4c9d](https://github.com/agentkeeper-ai/agentkeeper/commit/c5c4c9d7ba364463c3263e3a6a8d9888ebf5c760))
* **renderer:** replace projectsStore with TSQ useProjectsQuery across all consumers ([e37064c](https://github.com/agentkeeper-ai/agentkeeper/commit/e37064c11bdf78639f342e704055f06f61569993))
* **renderer:** replace sessionsListStore with TSQ useSessionsListQuery ([9edb8f1](https://github.com/agentkeeper-ai/agentkeeper/commit/9edb8f1925c53188adf019ce4e954da9dcf04f00))
* replace Jira kanban board with filterable grouped list view ([7e34c42](https://github.com/agentkeeper-ai/agentkeeper/commit/7e34c428ab09ce4a87c02e110563875e3637cb4f))
* replace JSON + localStorage persistence with SQLite via Drizzle ([8467d87](https://github.com/agentkeeper-ai/agentkeeper/commit/8467d873fa00a495ea46ef63c06234a7463541e3))
* restore session deletion from sidebar ([#54](https://github.com/agentkeeper-ai/agentkeeper/issues/54)) ([5284a81](https://github.com/agentkeeper-ai/agentkeeper/commit/5284a818b19def5e154ca7ad26b128cd4893bc9d))
* **roles:** add AI generate button to role editor ([b31483b](https://github.com/agentkeeper-ai/agentkeeper/commit/b31483b8a3882f9180e86ee9fd3b356762172532))
* **runtime:** enforce onFailure, openMessaging slot policies ([116be8d](https://github.com/agentkeeper-ai/agentkeeper/commit/116be8d6abea044d8c8a60018563a2912f068014))
* **sdk:** add manifest, protocol types and lifecycle hooks ([ba8be09](https://github.com/agentkeeper-ai/agentkeeper/commit/ba8be093d040829d3a79b70574635223d0bd15b1))
* session chat enhancements ([#86](https://github.com/agentkeeper-ai/agentkeeper/issues/86)) ([3dc5e57](https://github.com/agentkeeper-ai/agentkeeper/commit/3dc5e5750b4c88d6fdf96037983a1dcf3e27a033))
* session draft prompt redesign plan ([#57](https://github.com/agentkeeper-ai/agentkeeper/issues/57)) ([83a69fd](https://github.com/agentkeeper-ai/agentkeeper/commit/83a69fdfc3a69a736fd80c5329a45c309ff1b8a0))
* session sidebar project tree ([#53](https://github.com/agentkeeper-ai/agentkeeper/issues/53)) ([5c95498](https://github.com/agentkeeper-ai/agentkeeper/commit/5c954984dcf6a061a1a6b94af5e077183bccd7ec))
* **session:** collapse project filter into a popover ([#33](https://github.com/agentkeeper-ai/agentkeeper/issues/33)) ([9f70157](https://github.com/agentkeeper-ai/agentkeeper/commit/9f70157d343377186f35bb98939e0b29585ecf18))
* **session:** per session context ([#32](https://github.com/agentkeeper-ai/agentkeeper/issues/32)) ([c5b4fa2](https://github.com/agentkeeper-ai/agentkeeper/commit/c5b4fa2f43fd2cd1ad123ea2205590046ed2881a))
* **sessions:** add select mode with bulk delete ([94c4f9a](https://github.com/agentkeeper-ai/agentkeeper/commit/94c4f9a2607f841e395f8a5eab63beaac2d04eeb))
* **sessions:** align select mode UI with mockup ([f72abc0](https://github.com/agentkeeper-ai/agentkeeper/commit/f72abc0d74f6f55cafb750f46eb642ff35d8a3f7))
* **sessions:** always show processing status bar, remove expand/collapse toggle ([c115e73](https://github.com/agentkeeper-ai/agentkeeper/commit/c115e736c7f52ce372557a9b82a57fa8d8e933a2))
* **session:** sessions list home ([#31](https://github.com/agentkeeper-ai/agentkeeper/issues/31)) ([b4beaf2](https://github.com/agentkeeper-ai/agentkeeper/commit/b4beaf2254b9d43fb482ab744dddb6a217881ce7))
* **session:** show recipient name in status bar when messaging an agent ([dbcd80c](https://github.com/agentkeeper-ai/agentkeeper/commit/dbcd80ccb2936be7e23a29e84c22dfe70dd5da40))
* **session:** show skill name in status bar when Skill tool is invoked ([390f391](https://github.com/agentkeeper-ai/agentkeeper/commit/390f391f6216e842847c6605c63f025495208629))
* **sessions:** move select action bar below stats cards ([d058641](https://github.com/agentkeeper-ai/agentkeeper/commit/d058641366d7f71e36576f62a1f42128bb8a320a))
* **sessions:** open persisted sessions lazily — no Resume button ([16303ac](https://github.com/agentkeeper-ai/agentkeeper/commit/16303ac292e40f781984bbbf40f4ae401c7de54c))
* **sessions:** per-type token breakdown tooltip on sparkline hover ([403ab3a](https://github.com/agentkeeper-ai/agentkeeper/commit/403ab3a7400ddebc623c81117348987ef20b3ffd))
* **sessions:** persist per-session draft messages ([d4f7b71](https://github.com/agentkeeper-ai/agentkeeper/commit/d4f7b71a8b739eb5c32e3c24b828ebe87d3bf2db))
* **sessions:** session-agent decoupling — Session = work unit, Agent = Claude instance ([27e7a38](https://github.com/agentkeeper-ai/agentkeeper/commit/27e7a3800541a6369f3f3a19a228585e214d979c))
* **sessions:** show plan-step progress on session cards ([8597ba2](https://github.com/agentkeeper-ai/agentkeeper/commit/8597ba288b5c50b967de3d5ee42aa124d98994a5))
* **settings:** Cancel/Save footer with dirty-state tracking ([f70f099](https://github.com/agentkeeper-ai/agentkeeper/commit/f70f099cdc7dfdb2eaf8f2240080ca66b6525cdd))
* **settings:** make session auto-delete opt-in, run on startup and shutdown ([#29](https://github.com/agentkeeper-ai/agentkeeper/issues/29)) ([9c3e137](https://github.com/agentkeeper-ai/agentkeeper/commit/9c3e13756e076aed67ea2948aa05618444320032))
* **shell:** hoist header above sidebar so toggle stays fixed ([b9e9fb0](https://github.com/agentkeeper-ai/agentkeeper/commit/b9e9fb0d08b2da6e5dbd445c4546f6b57d35d021))
* **stats:** sessions stats cards ([#30](https://github.com/agentkeeper-ai/agentkeeper/issues/30)) ([d666229](https://github.com/agentkeeper-ai/agentkeeper/commit/d66622964161a79febcb059b1ed65cba681f9e1e))
* **status-bar:** show file/query detail in tool status indicator ([e7633eb](https://github.com/agentkeeper-ai/agentkeeper/commit/e7633ebd021178cb04ab59883996f2cbc96fdd3a))
* stream SDK partial messages to transcript in real time ([77cfbf5](https://github.com/agentkeeper-ai/agentkeeper/commit/77cfbf52f352f3657a314a9c22496e19925c225f))
* surface Claude Code plugin commands (skills) in Commands view ([7fd10ef](https://github.com/agentkeeper-ai/agentkeeper/commit/7fd10ef536bb93e835385ace55c78098e1d02eff))
* **terminal:** persist PTY across panel close/reopen ([e01cf2b](https://github.com/agentkeeper-ai/agentkeeper/commit/e01cf2b18ba0f43585851963ff8f39e553805dbb))
* track per-token-type cost breakdown and add popover UI ([1d264b8](https://github.com/agentkeeper-ai/agentkeeper/commit/1d264b89302fb11dc3a15812c274c9da950b9a5c))
* **transcript:** add code-block copy button; spill large attachments to disk ([#5](https://github.com/agentkeeper-ai/agentkeeper/issues/5)) ([bd913df](https://github.com/agentkeeper-ai/agentkeeper/commit/bd913df871b659fb6d357a56147f8a79e9c5fc5f))
* **transcript:** edit user message + regenerate assistant response ([446c384](https://github.com/agentkeeper-ai/agentkeeper/commit/446c3840d8e4b6eba7c8787f45c29764fb726fb2))
* **transcript:** uniform image thumbnails with shared lightbox carousel ([b328089](https://github.com/agentkeeper-ai/agentkeeper/commit/b328089484161dd040a93524bd781f2729c85a36))
* **ui:** move view actions into left rails ([3cd0a9e](https://github.com/agentkeeper-ai/agentkeeper/commit/3cd0a9e00089765ee2ede046cdc1e04d1d0e7a78))
* **ui:** overlay elevation tokens for popovers and dialogs ([#19](https://github.com/agentkeeper-ai/agentkeeper/issues/19)) ([948bc7d](https://github.com/agentkeeper-ai/agentkeeper/commit/948bc7d13ff68b4e211da2cd510f6d67c99931dd))
* unified composer ([#18](https://github.com/agentkeeper-ai/agentkeeper/issues/18)) ([0d47c80](https://github.com/agentkeeper-ai/agentkeeper/commit/0d47c80e03cf2953a65d509cabcd0bdc125e2dfd))
* **watcher:** real-time FS and git status watching ([5206a8f](https://github.com/agentkeeper-ai/agentkeeper/commit/5206a8f142b662d1067adc3527f18d071d9bbec1))


### Bug Fixes

* **agencies:** default onFailure policy to 'continue' ([d4fe5b8](https://github.com/agentkeeper-ai/agentkeeper/commit/d4fe5b82f689ff172131dddd9b9250458bc56612))
* **agencies:** seed node positions before first render ([ed9f0d9](https://github.com/agentkeeper-ai/agentkeeper/commit/ed9f0d9052a906fa15006c52656a5c9f1c1c0a60))
* **agencies:** show auto-save flash in toolbar for graph mutations ([90eef84](https://github.com/agentkeeper-ai/agentkeeper/commit/90eef84db6ec20f696f10fecc0035911fdef4c22))
* **agencies:** use model-value on Switch for controlled state ([21dc993](https://github.com/agentkeeper-ai/agentkeeper/commit/21dc993ee4e13d1642065cc5aa96e5edbcfea893))
* agency role fanout routing ([#47](https://github.com/agentkeeper-ai/agentkeeper/issues/47)) ([f41b7ee](https://github.com/agentkeeper-ai/agentkeeper/commit/f41b7eed8cca4bfb7fad543f20efe010e02442a0))
* agency session pills ([#20](https://github.com/agentkeeper-ai/agentkeeper/issues/20)) ([65aa52f](https://github.com/agentkeeper-ai/agentkeeper/commit/65aa52f153622a9875d55f2e6a124bd197da568b))
* **agency:** set blocked status while agent awaits send_message reply ([827201f](https://github.com/agentkeeper-ai/agentkeeper/commit/827201fd36bd3d4b23ecfa3444970029cfc788a7))
* **agent:** deny Agent tool for agency agents ([#23](https://github.com/agentkeeper-ai/agentkeeper/issues/23)) ([e4d3569](https://github.com/agentkeeper-ai/agentkeeper/commit/e4d3569b27f0117ea6249abdb3be2d1a42867a56))
* **agent:** guard consumeStream finally block against editAndRerun race ([b04bd9a](https://github.com/agentkeeper-ai/agentkeeper/commit/b04bd9a32acccf8041fabc23f8b477de837fb6b7))
* **agent:** make MCP reconnect resilient and cover resume paths ([#8](https://github.com/agentkeeper-ai/agentkeeper/issues/8)) ([80bb990](https://github.com/agentkeeper-ai/agentkeeper/commit/80bb990fbb005b7b8a885d2e322798c807071d44))
* **agent:** preserve sdkSessionId when resuming existing agent ([4f5ff4b](https://github.com/agentkeeper-ai/agentkeeper/commit/4f5ff4b19743b91a6db99b2a4e585fe63495282e))
* **agent:** stop dropping user input sent during turn-end race ([#6](https://github.com/agentkeeper-ai/agentkeeper/issues/6)) ([6471546](https://github.com/agentkeeper-ai/agentkeeper/commit/64715462931e88476c87a80bad5fbf421d917671))
* **agent:** use live in-memory status for sibling agents in session rollup ([df3e728](https://github.com/agentkeeper-ai/agentkeeper/commit/df3e7287e1ea8bb96b9e9caa6da5973f982998ee))
* allow concurrent project sessions ([#84](https://github.com/agentkeeper-ai/agentkeeper/issues/84)) ([07ee0a0](https://github.com/agentkeeper-ai/agentkeeper/commit/07ee0a0d85bf9adc1e9d26715408130a90db8d6c))
* allow sessions on the current branch ([#83](https://github.com/agentkeeper-ai/agentkeeper/issues/83)) ([6ed4ecf](https://github.com/agentkeeper-ai/agentkeeper/commit/6ed4ecf1b078e5430ed915ababa2457de6872171))
* **auth:** unified API key guard — requireApiKey() + useApiKeyGuard composable ([4a36519](https://github.com/agentkeeper-ai/agentkeeper/commit/4a36519f74ff834d8ac1bde5c1cb95a04143e052))
* broadcast user messages to renderer so they appear in chat ([477a97e](https://github.com/agentkeeper-ai/agentkeeper/commit/477a97e1df9d0458d1bc9c0f891e4c148a78df73))
* **build:** update electron-builder for macOS signing ([#89](https://github.com/agentkeeper-ai/agentkeeper/issues/89)) ([32af8be](https://github.com/agentkeeper-ai/agentkeeper/commit/32af8bec0f32ee052e76af77c12f50cc45b102e8))
* **context-panel:** plan section disappears during step transitions ([4966920](https://github.com/agentkeeper-ai/agentkeeper/commit/4966920e0147e6dc0da69631bc8f5e01d327bb26))
* **context-panel:** show session-level token total, not per-agent ([5335bd9](https://github.com/agentkeeper-ai/agentkeeper/commit/5335bd9bcf2a886d1c34043e246634e789cfd7f3))
* count persisted sessions in StatsCards project donut ([99b7477](https://github.com/agentkeeper-ai/agentkeeper/commit/99b7477acba0b51388b5240e7975a82d81cbd243))
* **db:** migration 0006 — purge orphaned per-agent session rows ([e70c043](https://github.com/agentkeeper-ai/agentkeeper/commit/e70c04359f1e2c0a74ddca096406da0e6a95d189))
* deep-link to session on plan start and guard open-session button ([88bf6a2](https://github.com/agentkeeper-ai/agentkeeper/commit/88bf6a2565ff9560d16dd5f84f2f743a0ac3bc5a))
* deep-unwrap reactive proxies before saveAgency IPC ([574dbd8](https://github.com/agentkeeper-ai/agentkeeper/commit/574dbd897a68a848019b38247aa588f7204825ae))
* derive agency project path from file path, not reactive state ([f443f49](https://github.com/agentkeeper-ai/agentkeeper/commit/f443f49276e1285991ce724281aa917533d761c0))
* **desktop:** alias reserved icon component names ([#94](https://github.com/agentkeeper-ai/agentkeeper/issues/94)) ([54bf4d0](https://github.com/agentkeeper-ai/agentkeeper/commit/54bf4d0a424392c981c1c1957414d4a6d942a6b7))
* **desktop:** build sandboxed preloads as CommonJS ([#75](https://github.com/agentkeeper-ai/agentkeeper/issues/75)) ([bf449bc](https://github.com/agentkeeper-ai/agentkeeper/commit/bf449bc35fc78eacaa23e023f8f0f8ab2a5f1edf))
* **desktop:** detect and configure harness binaries ([#76](https://github.com/agentkeeper-ai/agentkeeper/issues/76)) ([5c06ee8](https://github.com/agentkeeper-ai/agentkeeper/commit/5c06ee885333d28e6e8723786750cd8b55dde2fc))
* **desktop:** forward transcript attributes ([#87](https://github.com/agentkeeper-ai/agentkeeper/issues/87)) ([d8285c6](https://github.com/agentkeeper-ai/agentkeeper/commit/d8285c62589d085ad8c4d984207487d9e023aa47))
* **desktop:** reload Codex transcripts ([#88](https://github.com/agentkeeper-ai/agentkeeper/issues/88)) ([3cd135d](https://github.com/agentkeeper-ai/agentkeeper/commit/3cd135d7ef9c4d4bbcbe0cd43c2fc623115ef7a5))
* **desktop:** restore sidebar action icons ([#90](https://github.com/agentkeeper-ai/agentkeeper/issues/90)) ([f576fb8](https://github.com/agentkeeper-ai/agentkeeper/commit/f576fb8ea57b4a3272fd425e1495c118bc34359f))
* **desktop:** stop interrupt from crashing the main process ([#78](https://github.com/agentkeeper-ai/agentkeeper/issues/78)) ([0ffa2a7](https://github.com/agentkeeper-ai/agentkeeper/commit/0ffa2a710b7fccfa7a7e5cac691ad11a8c205708))
* **desktop:** tolerate malformed role generation JSON ([fd8fb2a](https://github.com/agentkeeper-ai/agentkeeper/commit/fd8fb2a76f535a0ab5dfb309c976c0772a595f3c))
* display attached images in transcript and allow image-only first messages ([93dc511](https://github.com/agentkeeper-ai/agentkeeper/commit/93dc511383c4eff3dd066cab18ee0fedcfef97f7))
* **draft-session:** hide model and effort fields when agency is selected ([95d1343](https://github.com/agentkeeper-ai/agentkeeper/commit/95d13438d5765da2cddfca1089cca894264b7d1f))
* **draft-session:** keep form width stable when agency is selected ([4baeac6](https://github.com/agentkeeper-ai/agentkeeper/commit/4baeac6f337d9976a677de338689c829dfdc0b68))
* electron rebuild postinstall ([#46](https://github.com/agentkeeper-ai/agentkeeper/issues/46)) ([ffb36c7](https://github.com/agentkeeper-ai/agentkeeper/commit/ffb36c7501ffb97f1c360ebb520c72d1ca7e8d96))
* emit click before closing alert dialog action ([282372a](https://github.com/agentkeeper-ai/agentkeeper/commit/282372a2fc189c49180a23f38fd7fe338d79b84b))
* expand agency description field to textarea ([12c7ed4](https://github.com/agentkeeper-ai/agentkeeper/commit/12c7ed48a4c8fcf2d5043ee8ae9766a80abc15eb))
* **file-tree:** tone down git status colors in light mode ([1142cd7](https://github.com/agentkeeper-ai/agentkeeper/commit/1142cd7b30fad054d619d579b683746078515cc1))
* filter empty content blocks, update agency configs, and polish UI ([9c50299](https://github.com/agentkeeper-ai/agentkeeper/commit/9c50299749232ea58575592503553189ee86b547))
* **github:** move Refresh button to PR header tab bar ([990b516](https://github.com/agentkeeper-ai/agentkeeper/commit/990b516589557377538f041310dc7c546193da3b))
* **graph:** edge reconnection stays on release and restores on cancel ([4bb26d0](https://github.com/agentkeeper-ai/agentkeeper/commit/4bb26d084ed106efbe9169361d4e44940d862ae1))
* **graph:** isValidConnection excluded dragging edge from duplicate check ([6cabb57](https://github.com/agentkeeper-ai/agentkeeper/commit/6cabb572f26a9035292243e0f112880ea80f7dd8))
* **graph:** prevent duplicate connections via isValidConnection ([223f2b6](https://github.com/agentkeeper-ai/agentkeeper/commit/223f2b69c36e9e3c007e30f1bf2c43d65a32e26f))
* **harness:** guard model ids at the harness boundary ([#39](https://github.com/agentkeeper-ai/agentkeeper/issues/39)) ([02b6fad](https://github.com/agentkeeper-ai/agentkeeper/commit/02b6fadcf82ff141111753945759fd3a34ebd52f))
* include cache tokens in daily token totals ([4b62c00](https://github.com/agentkeeper-ai/agentkeeper/commit/4b62c00de29f440624fcbb1b883595545b449238))
* **input:** await FileReader before send so clipboard images reach Claude ([b9d229c](https://github.com/agentkeeper-ai/agentkeeper/commit/b9d229c9fbcb1f1ef1abdb33122ad059619371d8))
* keep session stream alive while background tasks are outstanding ([#21](https://github.com/agentkeeper-ai/agentkeeper/issues/21)) ([60ffe64](https://github.com/agentkeeper-ai/agentkeeper/commit/60ffe64216c255d900c5536e50f6a64fb1128c48))
* live-update app header branch on external git changes ([b018b50](https://github.com/agentkeeper-ai/agentkeeper/commit/b018b50890292b59da45d1f890a52b0db0619d4e))
* migrate existing ledger entries from UTC to local dates ([c01d497](https://github.com/agentkeeper-ai/agentkeeper/commit/c01d497c4ae4e5ad2cebfc66ff0235d687ebd0ff))
* migrate pre-ledger localStorage token stats into cost ledger ([703531a](https://github.com/agentkeeper-ai/agentkeeper/commit/703531aab952f501cd8c48f277ce744751090cd6))
* **monitor:** show plan progress on monitor grid session cards ([6f14137](https://github.com/agentkeeper-ai/agentkeeper/commit/6f141376dda6d3ada0ca5ef7889026d433b59669))
* navigate to focused session after draft promotion ([3751b94](https://github.com/agentkeeper-ai/agentkeeper/commit/3751b9454d53150f123cd1d16cabf3214544e83c))
* normalise skill source input and resolve GitHub SHA permalinks ([134361b](https://github.com/agentkeeper-ai/agentkeeper/commit/134361b7ef4eb4fd857e8b56b898f34a62084330))
* **notifications:** correct silent flag and clean up navigate listener ([892cc75](https://github.com/agentkeeper-ai/agentkeeper/commit/892cc7534a6963fb45d7fbdb4c4a17eb320ebd2c))
* omit empty commit groups from count and progress view ([ec86137](https://github.com/agentkeeper-ai/agentkeeper/commit/ec861371f20d9830842ca7146bd4a88fa23eb6ad))
* open external links in system browser instead of navigating app window ([430a758](https://github.com/agentkeeper-ai/agentkeeper/commit/430a758523178a6ec6e05f15f1b56218fe3bb607))
* optimize desktop packaging and add release previews ([#68](https://github.com/agentkeeper-ai/agentkeeper/issues/68)) ([e05036d](https://github.com/agentkeeper-ai/agentkeeper/commit/e05036d1ceb086d2dd8bdbd61737aa74b1e00f74))
* **orchestrator:** restore agency runtime on app restart ([bc6847e](https://github.com/agentkeeper-ai/agentkeeper/commit/bc6847e3d79151f2bf434559b823b3ca535a84de))
* **orchestrator:** resume agency runtime when resuming member session ([74c39f1](https://github.com/agentkeeper-ai/agentkeeper/commit/74c39f1926a8699c88243528481e6ac8e24bfc7c))
* **orchestrator:** route instance-id sends through deliverToInstance ([#24](https://github.com/agentkeeper-ai/agentkeeper/issues/24)) ([05033ca](https://github.com/agentkeeper-ai/agentkeeper/commit/05033ca0174f7fe5955fea9790a9255d9594d92b))
* **orchestrator:** timeout on send_message wait paths ([#25](https://github.com/agentkeeper-ai/agentkeeper/issues/25)) ([02272fc](https://github.com/agentkeeper-ai/agentkeeper/commit/02272fcef45310d0871ced8c7cb57c1664ee8cad))
* pass -uall to git status --porcelain to surface untracked files ([e8162ae](https://github.com/agentkeeper-ai/agentkeeper/commit/e8162ae09d832efbacc4de04de14cba103df70e5))
* pass attachments through draft promotion to initial session message ([9b7aeaa](https://github.com/agentkeeper-ai/agentkeeper/commit/9b7aeaafa336f0fc5431cf55df24b1fc0cf15c10))
* **planner:** broadcast plan:updated event on re-plan for real-time detail refresh ([155804b](https://github.com/agentkeeper-ai/agentkeeper/commit/155804bdd51dbf268e406935bdfb0bc6d6c38a4c))
* **planner:** fix stats card bottom padding and replan generating flag ([beec272](https://github.com/agentkeeper-ai/agentkeeper/commit/beec272191b45a3cd396d99aa914489d0845a23c))
* **planner:** live-refresh plan list and show in-progress banner ([2d78968](https://github.com/agentkeeper-ai/agentkeeper/commit/2d78968a1ed21cef80c225a9f360275261f53c0c))
* **planner:** preserve user prompt on re-plan and use update_plan MCP tool ([d7e661e](https://github.com/agentkeeper-ai/agentkeeper/commit/d7e661edbc266f8a0bf3b063fb77166165d49454))
* **planner:** replace clipping action menus with shadcn DropdownMenu ([09a0708](https://github.com/agentkeeper-ai/agentkeeper/commit/09a0708523c35a311836d62af523eb5ec409dd71))
* **planner:** replace poll with events for plan updates ([2bdfa6c](https://github.com/agentkeeper-ai/agentkeeper/commit/2bdfa6cfeb8089feca9672fe7ea82bc2e2a9fa7c))
* **planner:** replace step merge with full replacement to fix step removal ([6939b30](https://github.com/agentkeeper-ai/agentkeeper/commit/6939b30b4c99fa28246442a8650a358a6a6d204c))
* **planner:** resume existing session instead of creating a new one ([a94f5f9](https://github.com/agentkeeper-ai/agentkeeper/commit/a94f5f98577d2be7b59811f6356bba80eea3d41c))
* **planner:** revert planUpdated broadcast from UI updates, surface persistSteps errors ([c0a9a2b](https://github.com/agentkeeper-ai/agentkeeper/commit/c0a9a2ba088d7753034ff01d3e8fba988982f54b))
* **planner:** select agency at start time, not plan creation ([ea4863c](https://github.com/agentkeeper-ai/agentkeeper/commit/ea4863c2ad628d27c765b7b63e173826f32fbd61))
* **planner:** strip Vue reactive proxies before IPC in persistSteps ([e6fa5ed](https://github.com/agentkeeper-ai/agentkeeper/commit/e6fa5edd7355147b03e80ccbd09fe2a070fd3123))
* **planner:** use agency instanceId instead of role agent localId when linking plan ([bab0748](https://github.com/agentkeeper-ai/agentkeeper/commit/bab0748ea8e9f0ae5046900d589693c327dc78eb))
* **planner:** use controlled open state for step dropdowns ([9a994c8](https://github.com/agentkeeper-ai/agentkeeper/commit/9a994c827379f43d52204f18171a1b1e6e9d66ce))
* **planner:** wire context menu actions and add plan delete IPC ([43bb84a](https://github.com/agentkeeper-ai/agentkeeper/commit/43bb84a9ce354166141dbc2fcb0b3e657a6f86b9))
* **planner:** wrap progress percent below bar in stats card ([fc0b51f](https://github.com/agentkeeper-ai/agentkeeper/commit/fc0b51fe6e6d62ac1766ca4742f4065b2101eb08))
* **plans:** broadcast plan:updated on create; fix stale cache on nav; fix reactive guard in detail view ([36c78e1](https://github.com/agentkeeper-ai/agentkeeper/commit/36c78e1c7c2157ee0dea8c4253fad26250d7cbb2))
* **plans:** merge update_plan steps by id; use lucide icons in context panel ([cb74cdb](https://github.com/agentkeeper-ai/agentkeeper/commit/cb74cdb8d9df534143b03c77fe88ada83f822b01))
* **plans:** preserve original prompt on re-plan; guard create_plan against overwrite ([c3cbee1](https://github.com/agentkeeper-ai/agentkeeper/commit/c3cbee19a994232289722b58ab7628544b2cee1d))
* **plans:** reset step status on re-plan ([d3cfbce](https://github.com/agentkeeper-ai/agentkeeper/commit/d3cfbce9a1d5addd57666aa810aa996e0f7edb05))
* **plugins:** always clean up in-memory host state on disable error ([ef8ea63](https://github.com/agentkeeper-ai/agentkeeper/commit/ef8ea63bc321c2a2d48353f6d5b3da3da394aa1a))
* **plugins:** buffer ui contributions until renderer webContents is ready ([ed21bfe](https://github.com/agentkeeper-ai/agentkeeper/commit/ed21bfe1528892d3f8fec34ba53bf650b1baf8b0))
* **plugins:** buffer ui contributions until renderer webContents is ready ([5545ab3](https://github.com/agentkeeper-ai/agentkeeper/commit/5545ab3d52cbf53f07af25318db5820990a2e139))
* **plugins:** call onInstall before activate during plugin installation ([48d285b](https://github.com/agentkeeper-ai/agentkeeper/commit/48d285b9433ec5d5db97d26e1ae93be334429b19))
* **plugins:** register test plugin as bundled and activate dev plugins on startup ([e8ed6e8](https://github.com/agentkeeper-ai/agentkeeper/commit/e8ed6e834fc4cfb186731efa5684db3baecdb83d))
* **plugins:** remove stale host on disable and re-enable on dev reload ([1a67adc](https://github.com/agentkeeper-ai/agentkeeper/commit/1a67adcd86d285d29ec8042a9f8066b98085e339))
* **plugins:** robust uninstall for dead/crashed plugin processes ([74f1201](https://github.com/agentkeeper-ai/agentkeeper/commit/74f12018370eb5d71259ae8b679d5d63dfc81b28))
* **plugins:** status badge, sidebar reactivity, and enable/re-enable errors ([9a0ec1a](https://github.com/agentkeeper-ai/agentkeeper/commit/9a0ec1a858de0a317bbb52c397d542972ebfc441))
* **plugins:** use computed v-model binding in Switch instead of split prop/event ([12df477](https://github.com/agentkeeper-ai/agentkeeper/commit/12df47741efa9e8b308814b79c21f643688d7c7a))
* **plugins:** wire plugin:ui-contribution to renderer uiStore ([2f13579](https://github.com/agentkeeper-ai/agentkeeper/commit/2f13579177e74b548adb3e4788659e5aceda64b4))
* **plugins:** wire Switch to reka-ui modelValue so toggle reflects and changes state ([0542418](https://github.com/agentkeeper-ai/agentkeeper/commit/0542418e5616a4fc88b7424dc560f3b8ef71d62c))
* **plugins:** wire Switch via v-model + watcher instead of manual toggle handler ([29d5cfc](https://github.com/agentkeeper-ai/agentkeeper/commit/29d5cfc7c96d570994f6f74d5d25b828f861bc8b))
* preserve prompts when message delivery fails ([#77](https://github.com/agentkeeper-ai/agentkeeper/issues/77)) ([1311ac8](https://github.com/agentkeeper-ai/agentkeeper/commit/1311ac827edbb5f6e45f7d2b938f37765a1f5e5a))
* prevent Codex session start hangs ([#85](https://github.com/agentkeeper-ai/agentkeeper/issues/85)) ([abd9613](https://github.com/agentkeeper-ai/agentkeeper/commit/abd9613683b46d839b5cc40d392397d5880f4661))
* remove inline project picker; wire draft to global project selectors ([d5f7a02](https://github.com/agentkeeper-ai/agentkeeper/commit/d5f7a0224a8be92246bc8348dda3e1e677144331))
* **renderer:** keep keyStored in sync with storedApiKeyStored after mutations ([7735995](https://github.com/agentkeeper-ai/agentkeeper/commit/7735995f7c052d30ec209d76265b9abef809dce6))
* **renderer:** settings changes now persist across navigation ([d3fb47f](https://github.com/agentkeeper-ai/agentkeeper/commit/d3fb47f7b648776c554fcd02bf0e2224bf8a997d))
* repair skipped plugin registry migration ([#67](https://github.com/agentkeeper-ai/agentkeeper/issues/67)) ([87f5a35](https://github.com/agentkeeper-ai/agentkeeper/commit/87f5a35fe9ef917ab188311db3ca4fce7e2aa188))
* reset stale running sessions at startup and fix plugin migration ([5d55e4f](https://github.com/agentkeeper-ai/agentkeeper/commit/5d55e4f921a49df39c658719127f0c98c094e5b4))
* restore token stats persistence across restarts ([14e89c7](https://github.com/agentkeeper-ai/agentkeeper/commit/14e89c7bb1009c6113bcb33bb22959d6a6494c10))
* **roles:** drop allowedTools, add disallowedTools plumbing ([#22](https://github.com/agentkeeper-ai/agentkeeper/issues/22)) ([8ac937a](https://github.com/agentkeeper-ai/agentkeeper/commit/8ac937a3a366901a73fe8cb6e8620c8b2b5a2049))
* **roles:** replace description input with textarea ([d9ed2b2](https://github.com/agentkeeper-ai/agentkeeper/commit/d9ed2b2ec99469c7fa7a73c622a7466912db3ad5))
* **roles:** strip all leading newlines from system prompt on parse ([4e35cee](https://github.com/agentkeeper-ai/agentkeeper/commit/4e35cee4b26fc117f4926b8da9a60c567353dd0e))
* route historical sessions through openHistorical ([7e5e7f0](https://github.com/agentkeeper-ai/agentkeeper/commit/7e5e7f040908c46d1bdfbde4afff55c9bf8ceb39))
* session model switching and labels ([#82](https://github.com/agentkeeper-ai/agentkeeper/issues/82)) ([7d3aa4f](https://github.com/agentkeeper-ai/agentkeeper/commit/7d3aa4f8641873489791d3c855183381197df4d2))
* **session:** blank draft when opening a not-loaded historical session ([#36](https://github.com/agentkeeper-ai/agentkeeper/issues/36)) ([ce5308f](https://github.com/agentkeeper-ai/agentkeeper/commit/ce5308fd3df495457111b9a7c7eebb0c00fb88de))
* **session:** persist turn timing in store to survive session switches ([3cdf71e](https://github.com/agentkeeper-ai/agentkeeper/commit/3cdf71e6095f26df92b0274d135ef967ad01fbe6))
* **session:** replace misleading message count in regenerate toast ([dafef2e](https://github.com/agentkeeper-ai/agentkeeper/commit/dafef2eb44fd11cdd6ac31d49fa57e21f4a8556c))
* **sessions:** auto-track running sessions in store after renderer refresh ([bbed193](https://github.com/agentkeeper-ai/agentkeeper/commit/bbed193f78a1be67ea78f2aa585090a0bcdbb23d))
* **sessions:** cascade interrupt to all agency sub-agents ([ba2e443](https://github.com/agentkeeper-ai/agentkeeper/commit/ba2e4436d650be3093935bd1b4aba3a1ea26b33b))
* **sessions:** filter out sub-agent JSONL sessions from history list ([2a107db](https://github.com/agentkeeper-ai/agentkeeper/commit/2a107dbded00e8b4c6d180597b1c6f3fbd00575b))
* **sessions:** fix interrupt cascade — early return skipped sub-agents ([518c9ec](https://github.com/agentkeeper-ai/agentkeeper/commit/518c9ecf9ac78aed7f567b10e41feec8c6875529))
* **session:** show role name in SESSION panel for standalone sessions ([01a11c8](https://github.com/agentkeeper-ai/agentkeeper/commit/01a11c8fed54d1fb420f26d387be442eeb88ba56))
* **sessions:** load persisted session transcript reactively ([f8bcec5](https://github.com/agentkeeper-ai/agentkeeper/commit/f8bcec52bba9bc701f52275ebfe8e9879734c412))
* **sessions:** open persisted session before navigating to it ([edc63e1](https://github.com/agentkeeper-ai/agentkeeper/commit/edc63e11354197347c0d56a9304dd49d9d731857))
* **sessions:** persist plan state to DB and restore on reload ([9c80327](https://github.com/agentkeeper-ai/agentkeeper/commit/9c803270008f972d40bb37359ebf84aecc06ba0c))
* **sessions:** persist plan state to DB on TodoWrite ([074e976](https://github.com/agentkeeper-ai/agentkeeper/commit/074e97615b07e0eacb3b8f7797d68fe0a48c64a6))
* **sessions:** populate solo agent in promoteDraft so editAndRerun can find it ([3afbc70](https://github.com/agentkeeper-ai/agentkeeper/commit/3afbc702c8c7eee1e6d8b1c64463a5b7f528a49d))
* **sessions:** position token breakdown tooltip below sparkline ([4569ab9](https://github.com/agentkeeper-ai/agentkeeper/commit/4569ab905f50c9c6849916d1c822a76ac8e5cf48))
* **sessions:** preserve image attachments across edit-and-rerun ([#15](https://github.com/agentkeeper-ai/agentkeeper/issues/15)) ([c9bb9ce](https://github.com/agentkeeper-ai/agentkeeper/commit/c9bb9ce93fd3c04d9587d6a310b76cf6b5d88d23))
* **sessions:** save attachments with draft ([5820aa0](https://github.com/agentkeeper-ai/agentkeeper/commit/5820aa067b1f13bb53d6b4433603cbf468bc83af))
* **sessions:** show entry-point session instead of most-active sub-agent in sidebar ([4bbd3c0](https://github.com/agentkeeper-ai/agentkeeper/commit/4bbd3c03dd9ac8c95ebffa923ef842a36c85bdce))
* **sessions:** show light-gray placeholder donut when no project sessions ([6620e9f](https://github.com/agentkeeper-ai/agentkeeper/commit/6620e9fcba7718689c721acb34348ae3df20f81f))
* **sessions:** use prevLiveId to prevent draft bleed across sessions ([6e1bbeb](https://github.com/agentkeeper-ai/agentkeeper/commit/6e1bbeb23b999073d0a38f5dc12d98900e2c5011))
* **settings:** add save() diagnostics to trace persistence failure ([b7fbfd0](https://github.com/agentkeeper-ai/agentkeeper/commit/b7fbfd0fa183f53f8382280185ae0cf44eb8c841))
* **settings:** don't invalidate prefetch on mount ([cca9991](https://github.com/agentkeeper-ai/agentkeeper/commit/cca9991e40ac07936404f99fab4ad628490294d9))
* **settings:** remove save() diagnostics ([4339d7a](https://github.com/agentkeeper-ai/agentkeeper/commit/4339d7acda6a4925d35e2442bf8209da8b9d732d))
* **settings:** robust persistence, Sonner toast, table layout ([64c6ddd](https://github.com/agentkeeper-ai/agentkeeper/commit/64c6ddde4c1d3279aa08cd2636db0dfce1833769))
* **sidebar:** center icons when collapsed ([4188d5d](https://github.com/agentkeeper-ai/agentkeeper/commit/4188d5d3736a12789199788d1e87852f1ef73683))
* **sidebar:** fixed-width icon cell for zero-shift YouTube-style collapse ([b1ba7dc](https://github.com/agentkeeper-ai/agentkeeper/commit/b1ba7dc70bc9ad411648d9cc783474678b6e682b))
* **sidebar:** lock icon position by keeping group padding constant ([644bb90](https://github.com/agentkeeper-ai/agentkeeper/commit/644bb901b004c882667f5f1b806af3bbc29d0ad4))
* **sidebar:** prevent height growth on collapse for sm-size buttons ([695f22a](https://github.com/agentkeeper-ai/agentkeeper/commit/695f22a1f45fdab08d8eba2e2e47c725228103ee))
* **sidebar:** remove state-dependent gap from SidebarContent ([05c1394](https://github.com/agentkeeper-ai/agentkeeper/commit/05c139494ad5240a2f9de3836d3aba0581192a6c))
* **sidebar:** smooth icon centering via always-on flex justify-center ([426a4ce](https://github.com/agentkeeper-ai/agentkeeper/commit/426a4ce4cb5c9cb60026d7811abc77780069d871))
* **stats:** merge in-progress tokens into total on restart ([318e956](https://github.com/agentkeeper-ai/agentkeeper/commit/318e956e100b6b16dcac11012260b06dc934525c))
* **stats:** restore per-type token breakdown and turn count after restart ([6dc6f7d](https://github.com/agentkeeper-ai/agentkeeper/commit/6dc6f7dd6e95413f654e3837476a325866008473))
* strip Vue reactive Proxy before IPC in session start with role ([7e679c3](https://github.com/agentkeeper-ai/agentkeeper/commit/7e679c3e94fbb239977f29a0a691b831d5b62179))
* sync DraftSessionPanel project with sidebar focus ([ee9819c](https://github.com/agentkeeper-ai/agentkeeper/commit/ee9819c2e44c71d69b03a0b01d4924fe62b63f8e))
* sync new draft active branch ([#81](https://github.com/agentkeeper-ai/agentkeeper/issues/81)) ([00456ef](https://github.com/agentkeeper-ai/agentkeeper/commit/00456ef8e68af6f3eb9a24ceb8611d0c988da2d1))
* **transcript:** always show edit/regenerate on non-draft sessions ([391c3bf](https://github.com/agentkeeper-ai/agentkeeper/commit/391c3bffa30c5c15c461bbd5881e239948ae03e3))
* **transcript:** collapse split layout when agentEvents is empty after eviction ([b5dd7c8](https://github.com/agentkeeper-ai/agentkeeper/commit/b5dd7c8b4897a9f475f9804caa6563bd551bb8a5))
* **transcript:** hide empty-text assistant bubbles from tool-call-only turns ([07ab9e1](https://github.com/agentkeeper-ai/agentkeeper/commit/07ab9e1ba06a6d7dfe33411716e09acaef2ea535))
* **transcript:** lay images out in a flex row instead of stacking ([1213971](https://github.com/agentkeeper-ai/agentkeeper/commit/1213971ec2a492bb4e8e575be26d92951a9d77d9))
* **transcript:** prevent shiki code blocks from causing horizontal scroll ([2f2ce54](https://github.com/agentkeeper-ai/agentkeeper/commit/2f2ce542b76237a9e52ab20b8c8f4d90363dcf79))
* **transcript:** reclassify Agent-tool sub-agent prompts as delegated-task ([9dd0163](https://github.com/agentkeeper-ai/agentkeeper/commit/9dd01632af85815e2be20cb442a2e1ad9331d2fa))
* **transcript:** show edit/regenerate on completed sessions ([7d58774](https://github.com/agentkeeper-ai/agentkeeper/commit/7d58774ef5ea87603eb61a847591071805f168cc))
* **transcript:** stop mislabeling agency entry-point prompt as delegated task ([#9](https://github.com/agentkeeper-ai/agentkeeper/issues/9)) ([c5475ab](https://github.com/agentkeeper-ai/agentkeeper/commit/c5475abbb30b842b04a578c0f69958535f3644fc))
* **transcript:** treat empty thinking blocks as invisible ([29fca8b](https://github.com/agentkeeper-ai/agentkeeper/commit/29fca8b96b37a865aba90c083c5321ee55d3ea2d))
* treat suspended as quiescent and show filtered undo count ([c244d9f](https://github.com/agentkeeper-ai/agentkeeper/commit/c244d9fd14ff4be49d2720d0fde5326b0c7172fe))
* **ui:** restore code block visibility in light mode ([c8b0225](https://github.com/agentkeeper-ai/agentkeeper/commit/c8b022578e9d019940a4ad892f232785aa91031b))
* **ui:** show full file path in tooltip for truncated commit file names ([dd3acca](https://github.com/agentkeeper-ai/agentkeeper/commit/dd3acca212e627cb00786559f1f4773382e75d11))
* use renderer-derived session counts in StatsCards to avoid stale main-process values ([29df08a](https://github.com/agentkeeper-ai/agentkeeper/commit/29df08a236917dc1c52487f0ab563e13f0977528))
* **welcome:** sync project removal with shared projects store ([472605c](https://github.com/agentkeeper-ai/agentkeeper/commit/472605c287c1879602f6431bb56df4985d62a045))


### Performance Improvements

* apply content-visibility to transcript message articles ([9a4f8ad](https://github.com/agentkeeper-ai/agentkeeper/commit/9a4f8adc8e2d2192cd833e75023a68c07cb458a1))
* prefetch route data before component mount ([bd81a70](https://github.com/agentkeeper-ai/agentkeeper/commit/bd81a70cb14bd5c4aaf7d504c744099c47f538dd))
* **transcript:** virtual scrolling + transcript query cache ([f7db8f7](https://github.com/agentkeeper-ai/agentkeeper/commit/f7db8f768548473f541ef94c168dd4a25ad46062))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @agentkeeper/core bumped to 0.1.0
    * @agentkeeper/sdk bumped to 0.1.0
