'use strict';

const { applyDecisions, createTextJob } = require('./text-engine.cjs');
const { createReceipt, renderRemovalNote } = require('./receipt.cjs');
const { verifySanitizedOutput } = require('./verification.cjs');
const {
  extractDocxText,
  inventoryDocxBuffer,
  rebuildDocx,
} = require('./docx.cjs');
const { verifyDocxOutput } = require('./docx-verification.cjs');
const { findModelCandidates, findDeterministicValues } = require('./values.cjs');
const { scanOutput } = require('./verify-pass.cjs');

module.exports = {
  applyDecisions,
  createReceipt,
  renderRemovalNote,
  createTextJob,
  extractDocxText,
  inventoryDocxBuffer,
  rebuildDocx,
  verifyDocxOutput,
  verifySanitizedOutput,
  findDeterministicValues,
  findModelCandidates,
  scanOutput,
};
