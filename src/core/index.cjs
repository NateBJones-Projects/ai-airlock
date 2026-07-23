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
};
