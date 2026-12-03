#!/usr/bin/env node
"use strict";

const { program } = require("@caporal/core");
const pkg = require("../package.json");

program
  .name("adom")
  .bin("adom")
  .description("Traitement des plannings d'intervention de l'association Adom (Tiloint)")
  .version(pkg.version);

program.action(async ({ program: instance }) => {
  await instance.run(["help"]);
});

program.run();
