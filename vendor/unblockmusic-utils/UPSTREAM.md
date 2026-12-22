# unblockmusic-utils

Source: `@neteasecloudmusicapienhanced/unblockmusic-utils@0.4.5` (npm, MIT, see LICENSE).

Integrity: `sha512-8BVbf80pKLpVdK6M+TJYMYB8V3hzIrBy0iVY1SP4hxZTqZAVTowC/lVn0gMHV6uc6e6BVXzFYUL0H4CTLdNmKQ==`

Imported runtime directories: src and modules. The API uses matchID directly.
Local changes: replace directory scanning with literal lazy imports in src/providers.js
and remove an unused import. Register each new module there in fallback order.
Providers return null on a miss and propagate request errors to matchID, which
classifies failures without logging raw provider messages or signed URLs.
The parent package supplies axios and @unblockneteasemusic/server.
Local guard.js owns queueing, cancellation and provider cooldowns. The Axios
adapters forward AbortSignal. Keep the two redirect adapters single-attempt:
they accept both Location headers and plain URL responses without replaying failures.
The unm adapter silences that package's logger before its first import. When
updating the pinned package, verify that its child loggers still honor this.
Keep the module directory in deployment bundles and verify the offline tests after updates.
