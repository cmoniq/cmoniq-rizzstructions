---
title: "Context specification — rizzstructions"
sidebar_position: 9
description: "The context sections that rizzstructions writes into the context."
draft_state: reviewed
reviewed_by: The developer
reviewed: 2026-12-07
---

# Context specification — rizzstructions

The marks are written as SRQ-HRN-101 states.

The developer approved and reviewed this specification on 2026-12-07 (SRQ-HRN-100 of the harness specification). One kind per prompt type, as the terms of rizzstructions name them — the conditional instruction is a kind of its own, added on 2026-12-07. rizzstructions writes no landmarks.

## Context sections

| Kind | Written with | Origin | State |
|---|---|---|---|
| `rizzstructions.reminder` | a general reminder | the prompt | implemented |
| `rizzstructions.handbook` | a rule of a project handbook | the prompt | implemented |
| `rizzstructions.manual` | a usage manual | the prompt | implemented |
| `rizzstructions.domain` | a craft domain | the prompt | implemented |
| `rizzstructions.skill` | a skill | the skill (`skill:<id>`, form omitted so newer forms supersede earlier ones) | implemented |
| `rizzstructions.instruction` | a conditional instruction | the prompt | implemented |
