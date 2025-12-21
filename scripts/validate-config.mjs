#!/usr/bin/env node

import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import YAML from 'yaml';

const schemaPath = resolve(process.cwd(), 'schema/mergeguard.schema.json');
const configPath = resolve(process.cwd(), '.github/mergeguard.yml');

try {
  // Load schema
  const schemaJson = JSON.parse(readFileSync(schemaPath, 'utf8'));
  
  // Load config
  const configYaml = readFileSync(configPath, 'utf8');
  const config = YAML.parse(configYaml);
  
  // Validate
  const ajv = new Ajv({ allErrors: true, verbose: true });
  addFormats(ajv);
  const validate = ajv.compile(schemaJson);
  const valid = validate(config);
  
  if (!valid) {
    console.error('❌ MergeGuard configuration validation failed:');
    console.error('');
    if (validate.errors) {
      for (const error of validate.errors) {
        const path = error.instancePath || '/';
        console.error(`  ${path}: ${error.message}`);
        if (error.params) {
          console.error(`    Details: ${JSON.stringify(error.params)}`);
        }
      }
    }
    console.error('');
    process.exit(1);
  }
  
  console.log('✅ MergeGuard configuration is valid');
  process.exit(0);
} catch (error) {
  console.error('❌ Error validating MergeGuard configuration:');
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
