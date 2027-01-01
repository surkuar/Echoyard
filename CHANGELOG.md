# Changelog

## [0.5.0](https://github.com/surkuar/Echoyard/compare/v0.4.0...v0.5.0) (2027-01-01)


### Features

* add assertions directly from response values ([#180](https://github.com/surkuar/Echoyard/issues/180)) ([4681de4](https://github.com/surkuar/Echoyard/commit/4681de4d6106cd7dbcf5906c33d17b7079cc8d7a))

## [0.4.0](https://github.com/surkuar/Echoyard/compare/v0.3.0...v0.4.0) (2027-01-01)


### Features

* **postman:** export assertions and capture rules as test scripts ([#177](https://github.com/surkuar/Echoyard/issues/177)) ([9c09637](https://github.com/surkuar/Echoyard/commit/9c09637cc9f1168fa9f791fab8bf8e13ba5147ba))


### Bug Fixes

* default bare loopback hosts to HTTP ([#181](https://github.com/surkuar/Echoyard/issues/181)) ([586a2b5](https://github.com/surkuar/Echoyard/commit/586a2b56be7ad78befff2bb623267e9265a83aa5))
* **deps-dev:** bump the minor-and-patch group with 2 updates ([#179](https://github.com/surkuar/Echoyard/issues/179)) ([dd17a46](https://github.com/surkuar/Echoyard/commit/dd17a46bbfcfc8490b8d3de96b293a430799b1cc))
* **postman:** read assertion and capture paths as the app does ([#183](https://github.com/surkuar/Echoyard/issues/183)) ([b24a263](https://github.com/surkuar/Echoyard/commit/b24a2635d894bda6ad44b2640f05e69d3554fa86))

## [0.3.0](https://github.com/surkuar/Echoyard/compare/v0.2.1...v0.3.0) (2026-12-30)


> **Note:** for OpenAPI specs with several servers, environments are now named after each server instead of the API. Update any `--env` value that used the API title.

### Features

* **openapi:** create one environment per server ([#139](https://github.com/surkuar/Echoyard/issues/139)) ([#172](https://github.com/surkuar/Echoyard/issues/172)) ([ecf6939](https://github.com/surkuar/Echoyard/commit/ecf693915157e5319b64ddcccdc6920c4ded388c))
* **runner:** retry failed requests and honor Retry-After ([#138](https://github.com/surkuar/Echoyard/issues/138)) ([#171](https://github.com/surkuar/Echoyard/issues/171)) ([1f022c6](https://github.com/surkuar/Echoyard/commit/1f022c60433bda1689ac9fb04ca4ca52d1432d76))
* **ui:** add bulk edit toggle for params, headers and form fields ([#173](https://github.com/surkuar/Echoyard/issues/173)) ([c103257](https://github.com/surkuar/Echoyard/commit/c1032577aa95db07d4aec174766364a801d38175))
* **ui:** customize workspace keyboard shortcuts ([#174](https://github.com/surkuar/Echoyard/issues/174)) ([7cc6e5a](https://github.com/surkuar/Echoyard/commit/7cc6e5a6cd9b1dcbc99945df947da126efcfb68e)), refs [#151](https://github.com/surkuar/Echoyard/issues/151)


### Bug Fixes

* keep form files with their own request in bulk edit ([#176](https://github.com/surkuar/Echoyard/issues/176)) ([e4a1064](https://github.com/surkuar/Echoyard/commit/e4a1064d725d5aadfbb1e5210196d43b2c669bf1))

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
