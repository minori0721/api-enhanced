# unblockmusic-utils

Source: `@neteasecloudmusicapienhanced/unblockmusic-utils@0.4.5` (npm, MIT, see LICENSE).

Integrity: `sha512-8BVbf80pKLpVdK6M+TJYMYB8V3hzIrBy0iVY1SP4hxZTqZAVTowC/lVn0gMHV6uc6e6BVXzFYUL0H4CTLdNmKQ==`

Imported runtime directories: src and modules. The API uses matchID directly.
Local changes: replace directory scanning with literal lazy imports in src/providers.js
and remove an unused import. Register each new module there in fallback order.
The parent package supplies axios and @unblockneteasemusic/server.
Keep the module directory in deployment bundles and verify the offline tests after updates.
