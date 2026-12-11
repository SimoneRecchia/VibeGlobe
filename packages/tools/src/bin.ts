#!/usr/bin/env node
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/** Entry point of the `vibeglobe-data` command. */
import { main, processIo } from './cli.js';

process.exitCode = await main(process.argv.slice(2), processIo());
