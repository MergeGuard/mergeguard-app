import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import YAML from 'yaml';

describe('ReviewStack Configuration Schema', () => {
  let ajv: Ajv;
  let schema: any;

  beforeAll(() => {
    const schemaPath = resolve(process.cwd(), 'schema/reviewstack.schema.json');
    schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    ajv = new Ajv({ allErrors: true, verbose: true });
    addFormats(ajv);
  });

  describe('Valid configurations', () => {
    it('should validate the actual reviewstack.yml config', () => {
      const configPath = resolve(process.cwd(), '.github/reviewstack.yml');
      const configYaml = readFileSync(configPath, 'utf8');
      const config = YAML.parse(configYaml);

      const validate = ajv.compile(schema);
      const valid = validate(config);

      expect(valid).toBe(true);
      if (!valid) {
        console.error('Validation errors:', validate.errors);
      }
    });

    it('should validate a minimal config', () => {
      const config = {
        rules: [
          {
            name: 'Test rule',
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(true);
    });

    it('should validate config with all rule properties', () => {
      const config = {
        rules: [
          {
            name: 'Complete rule',
            description: 'A rule with all properties',
            if: {
              maxLocChanged: 100,
              paths: ['src/**'],
              excludePaths: ['test/**'],
              author: 'dependabot[bot]',
              semverLevel: 'patch',
              labels: ['dependencies'],
            },
            require: {
              approvals: 2,
              fromOwners: true,
              teams: ['platform'],
              users: ['admin'],
            },
            action: {
              autoApprove: true,
              autoMerge: {
                requireChecks: true,
                mergeMethod: 'squash',
              },
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(true);
    });

    it('should validate semverLevel as array', () => {
      const config = {
        rules: [
          {
            name: 'Array semver',
            if: {
              semverLevel: ['patch', 'minor'],
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(true);
    });
  });

  describe('Invalid configurations', () => {
    it('should reject config without rules', () => {
      const config = {};

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
      expect(validate.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.stringContaining("must have required property 'rules'"),
          }),
        ])
      );
    });

    it('should reject rule without name', () => {
      const config = {
        rules: [
          {
            description: 'Missing name',
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });

    it('should reject invalid maxLocChanged', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            if: {
              maxLocChanged: -5,
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });

    it('should reject invalid semverLevel value', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            if: {
              semverLevel: 'invalid',
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });

    it('should reject invalid mergeMethod', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            action: {
              mergeMethod: 'invalid',
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });

    it('should reject empty arrays', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            if: {
              paths: [],
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });

    it('should reject additional properties in rule', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            unknownProperty: 'value',
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });
  });

  describe('AutoMerge configuration', () => {
    it('should validate autoMerge with requireChecks', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            action: {
              autoMerge: {
                requireChecks: true,
              },
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(true);
    });

    it('should validate autoMerge with mergeMethod', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            action: {
              autoMerge: {
                mergeMethod: 'rebase',
              },
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(true);
    });

    it('should validate autoMerge with both properties', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            action: {
              autoMerge: {
                requireChecks: false,
                mergeMethod: 'squash',
              },
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(true);
    });

    it('should validate empty autoMerge object', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            action: {
              autoMerge: {},
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(true);
    });

    it('should reject invalid mergeMethod in autoMerge', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            action: {
              autoMerge: {
                mergeMethod: 'invalid',
              },
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });

    it('should reject additional properties in autoMerge', () => {
      const config = {
        rules: [
          {
            name: 'Test',
            action: {
              autoMerge: {
                unknownProperty: 'value',
              },
            },
          },
        ],
      };

      const validate = ajv.compile(schema);
      expect(validate(config)).toBe(false);
    });
  });
});
