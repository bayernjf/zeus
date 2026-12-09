#!/usr/bin/env node
import { runZeusCli } from '../dist/cli.js';

void runZeusCli(process.argv.slice(2)).then(code => {
  process.exitCode = code;
});
