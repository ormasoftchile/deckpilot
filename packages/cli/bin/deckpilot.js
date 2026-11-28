#!/usr/bin/env node
'use strict';

require('../dist/cli')
  .run(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`deckpilot: ${error && error.stack ? error.stack : error}\n`);
    process.exitCode = 2;
  });
