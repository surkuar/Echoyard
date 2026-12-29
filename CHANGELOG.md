# Changelog

## [0.2.1](https://github.com/surkuar/Echoyard/compare/v0.2.0...v0.2.1) (2026-12-29)


### Bug Fixes

* require markdown-it 15.2.1 and release built-in dependency updates ([#169](https://github.com/surkuar/Echoyard/issues/169)) ([49b36b7](https://github.com/surkuar/Echoyard/commit/49b36b73edfe680adb493dd18a4fa0c66ad54ec6))

## [0.2.0](https://github.com/surkuar/Echoyard/compare/v0.1.0...v0.2.0) (2026-12-28)


### Features

* automate releases and add weekly compatibility checks ([#165](https://github.com/surkuar/Echoyard/issues/165)) ([ac7d683](https://github.com/surkuar/Echoyard/commit/ac7d683259972fa31c6c700be6e15cfb0876e7e1))


### Bug Fixes

* **cookies:** keep Digest challenge cookies on their source URL across redirects ([#161](https://github.com/surkuar/Echoyard/issues/161)) ([060059d](https://github.com/surkuar/Echoyard/commit/060059d9e610bddde64322ba03e382c5ca46b604))
* **cookies:** let Max-Age take precedence over Expires ([#163](https://github.com/surkuar/Echoyard/issues/163)) ([1bcdfab](https://github.com/surkuar/Echoyard/commit/1bcdfab78fd976499956878277980740cc185b8d))
* **sse:** strip the leading BOM while preserving empty data events ([#162](https://github.com/surkuar/Echoyard/issues/162)) ([3ce0af3](https://github.com/surkuar/Echoyard/commit/3ce0af32ec6fc49621c3e8a30e1134dea496b876))

### Also in this release

* Git panel for the workspace folder ([#158](https://github.com/surkuar/Echoyard/pull/158))
* Keep a collection in sync with its OpenAPI spec ([#159](https://github.com/surkuar/Echoyard/pull/159))
* OAuth 1.0 and NTLM auth ([#154](https://github.com/surkuar/Echoyard/pull/154))
* Faker-style dynamic variables such as `{{$randomEmail}}` ([#153](https://github.com/surkuar/Echoyard/pull/153))
* `{{variables}}` inside variable values are now resolved ([#152](https://github.com/surkuar/Echoyard/pull/152))
* Confirmation before deleting mock servers, routes and examples ([#157](https://github.com/surkuar/Echoyard/pull/157))
* Fixes for query params containing `#` or `&`, response charsets, cURL `-k` imports, assertion comparisons and mock route paths ([#126](https://github.com/surkuar/Echoyard/pull/126), [#127](https://github.com/surkuar/Echoyard/pull/127), [#128](https://github.com/surkuar/Echoyard/pull/128), [#129](https://github.com/surkuar/Echoyard/pull/129), [#156](https://github.com/surkuar/Echoyard/pull/156), [#164](https://github.com/surkuar/Echoyard/pull/164))
* **Now requires Node.js 22.19 or later** ([#123](https://github.com/surkuar/Echoyard/pull/123))
