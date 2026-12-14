#!/usr/bin/env node
import { printBuildTraceCheck } from '../lib/build-trace-check.mjs';

if (!printBuildTraceCheck()) process.exitCode = 1;
