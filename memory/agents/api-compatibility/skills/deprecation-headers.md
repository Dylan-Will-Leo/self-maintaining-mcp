---
name: deprecation-headers
version: 1
description: How to fix deprecation-headers findings, which flag Deprecation or Sunset headers on probe responses for an operation the spec doesn't mark deprecated.
---

# deprecation-headers

A `deprecation-headers` finding names an operation whose real responses carry a `Deprecation` or `Sunset` header, while the spec still shows it as current. Its evidence is a probe result with each header's value and, when it parses, its date. The operation still works until the sunset date.

## Fix

1. If the API's docs or changelog in the repo name a replacement, move the bound tools to it and update `api-bindings.yaml`. Keep each tool's name.
2. If nothing names one, keep the binding and add to each bound tool's description that it stops working on the sunset date, so agents prefer other tools.

Say in your change that the API's owner should mark the operation deprecated in the spec.

## Don't

- Remove the tool before the sunset date: it still works.
- Change the spec to mark the operation deprecated: the API's owner does that.
- Guess a replacement. If one is needed and nothing names one, end with needs a person.
