import { evaluateRules, filterByPriority, PullRequestEvaluationContext } from '../src/github/rules';
import { Rule, SemverLevel } from '../src/config';

// Helper to create a default context with required fields
function createContext(overrides: Partial<PullRequestEvaluationContext> = {}): PullRequestEvaluationContext {
  return {
    totalLocChanged: 0,
    files: [],
    labels: [],
    author: 'developer',
    approvals: new Set(),
    teamApprovals: new Map(),
    title: 'Test PR',
    semverLevel: null,
    stackedPRDependency: null,
    ...overrides,
  };
}

describe('evaluateRules', () => {
  describe('Small change - fast path rule', () => {
    const smallChangeRule: Rule = {
      name: 'Small change - fast path',
      description: 'Tiny changes can be merged with a single owner review.',
      if: {
        maxLocChanged: 5,
        excludePaths: ['infra/**', 'secrets/**'],
      },
      require: {
        approvals: 1,
      },
    };

    it('should match when LOC is within limit and paths are not excluded', () => {
      const context = createContext({
        totalLocChanged: 3,
        files: ['src/utils.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([smallChangeRule], context);

      expect(result.matched).toBe(true);
      expect(result.matchReasons).toContain('LOC changed (3) within max (5)');
      expect(result.matchReasons).toContain('Paths satisfied');
    });

    it('should not match when LOC exceeds limit', () => {
      const context = createContext({
        totalLocChanged: 10,
        files: ['src/utils.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([smallChangeRule], context);

      expect(result.matched).toBe(false);
    });

    it('should not match when paths are in excluded directories', () => {
      const context = createContext({
        totalLocChanged: 3,
        files: ['infra/terraform/main.tf'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([smallChangeRule], context);

      expect(result.matched).toBe(false);
    });

    it('should not match when secrets path is modified', () => {
      const context = createContext({
        totalLocChanged: 2,
        files: ['secrets/production.env'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([smallChangeRule], context);

      expect(result.matched).toBe(false);
    });

    it('should require approval when matched but no approvals present', () => {
      const context = createContext({
        totalLocChanged: 3,
        files: ['src/utils.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([smallChangeRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons.length).toBeGreaterThan(0);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Missing 1 approval(s)')
      );
    });

    it('should be satisfied when approval is present', () => {
      const context = createContext({
        totalLocChanged: 3,
        files: ['src/utils.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['owner']),
      });

      const [result] = evaluateRules([smallChangeRule], context);

      expect(result.matched).toBe(true);
      expect(result.approvalsRequired).toBe(1);
      expect(result.approvalsReceived).toBe(1);
    });
  });

  describe('Infrastructure and critical workflows rule', () => {
    const infraRule: Rule = {
      name: 'Infrastructure and critical workflows',
      description: 'Critical areas always need 2 approvals, including platform.',
      if: {
        paths: ['infra/**', 'k8s/**', '.github/workflows/**'],
      },
      require: {
        approvals: 2,
        teams: ['platform-team'],
      },
    };

    it('should match when infra files are modified', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['infra/terraform/main.tf', 'infra/terraform/variables.tf'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([infraRule], context);

      expect(result.matched).toBe(true);
      expect(result.matchReasons).toContain('Paths satisfied');
    });

    it('should match when k8s files are modified', () => {
      const context = createContext({
        totalLocChanged: 30,
        files: ['k8s/deployment.yaml'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([infraRule], context);

      expect(result.matched).toBe(true);
    });

    it('should match when GitHub workflow files are modified', () => {
      const context = createContext({
        totalLocChanged: 20,
        files: ['.github/workflows/ci.yml'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([infraRule], context);

      expect(result.matched).toBe(true);
    });

    it('should not match when only source files are modified', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['src/app.ts', 'src/utils.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([infraRule], context);

      expect(result.matched).toBe(false);
    });

    it('should require 2 approvals when matched', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['infra/terraform/main.tf'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const [result] = evaluateRules([infraRule], context);

      expect(result.matched).toBe(true);
      expect(result.approvalsRequired).toBe(2);
      expect(result.approvalsReceived).toBe(1);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Missing 1 approval(s)')
      );
    });

    it('should require team approval', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['infra/terraform/main.tf'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1', 'reviewer2']),
      });

      const [result] = evaluateRules([infraRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Awaiting approvals from teams: platform-team')
      );
    });
  });

  describe('merge queue mode', () => {
    it('treats approval, user, and team requirements as informational only', () => {
      const queueRule: Rule = {
        name: 'Queue-gated review policy',
        require: {
          approvals: 2,
          users: ['tech-lead'],
          teams: ['platform-team'],
        },
      };

      const context = createContext({
        approvals: new Set(['reviewer1']),
      });

      const [result] = evaluateRules([queueRule], context, undefined, { mode: 'merge_queue' });

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toHaveLength(0);
      expect(result.requirementStatuses).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'approvals', blocking: false }),
          expect.objectContaining({ type: 'users', blocking: false }),
          expect.objectContaining({ type: 'teams', blocking: false }),
        ]),
      );
    });

    it('still blocks on required checks in merge queue mode', () => {
      const queueRule: Rule = {
        name: 'Queue check gate',
        require: {
          approvals: 2,
          checks: ['ci'],
        },
      };

      const context = createContext({
        approvals: new Set(),
      });

      const checkStatus = {
        checks: [],
      };

      const [result] = evaluateRules([queueRule], context, checkStatus, { mode: 'merge_queue' });

      expect(result.unmetReasons).toContain('Missing required checks: ci.');
      expect(result.requirementStatuses).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'approvals', blocking: false }),
          expect.objectContaining({ type: 'checks', blocking: true }),
        ]),
      );
    });
  });

  describe('Dependabot patch updates rule', () => {
    const dependabotRule: Rule = {
      name: 'Dependabot patch updates',
      description: 'Patch-level dependency updates can be auto-approved and auto-merged.',
      if: {
        author: 'dependabot[bot]',
        semverLevel: 'patch', // Note: semverLevel is not fully implemented
      },
      action: {
        autoApprove: true,
        autoMerge: {
          requireChecks: true,
          mergeMethod: 'squash',
        },
      },
    };

    it('should not match due to semverLevel not being implemented', () => {
      // The semverLevel check causes the rule to not match
      // because semver parsing requires dependency metadata
      const context = createContext({
        totalLocChanged: 6,
        files: ['package.json', 'yarn.lock'],
        labels: [],
        author: 'dependabot[bot]',
        approvals: new Set(),
      });

      const [result] = evaluateRules([dependabotRule], context);

      // Note: Due to semverLevel check, this will not match in current implementation
      expect(result.matched).toBe(false);
    });

    it('should match author-only rule for dependabot', () => {
      // Test with a rule that only checks author (no semverLevel)
      const authorOnlyRule: Rule = {
        name: 'Dependabot updates',
        if: {
          author: 'dependabot[bot]',
        },
        action: {
          autoApprove: true,
          autoMerge: {
            requireChecks: true,
          },
        },
      };

      const context = createContext({
        totalLocChanged: 6,
        files: ['package.json', 'yarn.lock'],
        labels: [],
        author: 'dependabot[bot]',
        approvals: new Set(),
      });

      const [result] = evaluateRules([authorOnlyRule], context);

      expect(result.matched).toBe(true);
      expect(result.matchReasons).toContain('Author matches dependabot[bot]');
    });

    it('should not match when author is not dependabot', () => {
      const authorOnlyRule: Rule = {
        name: 'Dependabot updates',
        if: {
          author: 'dependabot[bot]',
        },
      };

      const context = createContext({
        totalLocChanged: 6,
        files: ['package.json', 'yarn.lock'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([authorOnlyRule], context);

      expect(result.matched).toBe(false);
    });

    it('should match author-only rule for any dependabot update regardless of semver level', () => {
      const authorOnlyRule: Rule = {
        name: 'Dependabot updates',
        if: {
          author: 'dependabot[bot]',
        },
        action: {
          autoApprove: true,
        },
      };

      // Test major update
      const majorContext = createContext({
        author: 'dependabot[bot]',
        semverLevel: 'major',
        title: 'Bump axios from 1.0.0 to 2.0.0',
      });
      const [majorResult] = evaluateRules([authorOnlyRule], majorContext);
      expect(majorResult.matched).toBe(true);

      // Test minor update
      const minorContext = createContext({
        author: 'dependabot[bot]',
        semverLevel: 'minor',
        title: 'Bump axios from 1.0.0 to 1.1.0',
      });
      const [minorResult] = evaluateRules([authorOnlyRule], minorContext);
      expect(minorResult.matched).toBe(true);

      // Test patch update
      const patchContext = createContext({
        author: 'dependabot[bot]',
        semverLevel: 'patch',
        title: 'Bump axios from 1.0.0 to 1.0.1',
      });
      const [patchResult] = evaluateRules([authorOnlyRule], patchContext);
      expect(patchResult.matched).toBe(true);
    });
  });

  describe('semverLevel with array values', () => {
    it('should match when detected level is in the array', () => {
      const rule: Rule = {
        name: 'Minor or patch updates',
        if: {
          semverLevel: ['patch', 'minor'],
        },
      };

      const patchContext = createContext({
        semverLevel: 'patch',
      });

      const [patchResult] = evaluateRules([rule], patchContext);
      expect(patchResult.matched).toBe(true);

      const minorContext = createContext({
        semverLevel: 'minor',
      });

      const [minorResult] = evaluateRules([rule], minorContext);
      expect(minorResult.matched).toBe(true);
    });

    it('should not match when detected level is not in the array', () => {
      const rule: Rule = {
        name: 'Minor or patch updates only',
        if: {
          semverLevel: ['patch', 'minor'],
        },
      };

      const majorContext = createContext({
        semverLevel: 'major',
      });

      const [result] = evaluateRules([rule], majorContext);
      expect(result.matched).toBe(false);
    });

    it('should match patch for array with only minor', () => {
      const rule: Rule = {
        name: 'Minor or lower',
        if: {
          semverLevel: ['minor'],
        },
      };

      const patchContext = createContext({
        semverLevel: 'patch',
      });

      const [result] = evaluateRules([rule], patchContext);
      expect(result.matched).toBe(true);
    });

    it('should show correct reason message for array values', () => {
      const rule: Rule = {
        name: 'Minor or patch updates',
        if: {
          semverLevel: ['patch', 'minor'],
        },
      };

      const context = createContext({
        semverLevel: 'patch',
      });

      const [result] = evaluateRules([rule], context);
      expect(result.matched).toBe(true);
      expect(result.matchReasons).toContainEqual(
        expect.stringContaining('patch or minor')
      );
    });
  });

  describe('Label-based rules', () => {
    const labelRule: Rule = {
      name: 'Hotfix rule',
      if: {
        labels: ['hotfix', 'urgent'],
      },
      require: {
        approvals: 1,
      },
    };

    it('should match when all required labels are present', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/fix.ts'],
        labels: ['hotfix', 'urgent', 'bug'],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([labelRule], context);

      expect(result.matched).toBe(true);
      expect(result.matchReasons).toContain('Labels present: hotfix, urgent');
    });

    it('should not match when some labels are missing', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/fix.ts'],
        labels: ['hotfix'],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([labelRule], context);

      expect(result.matched).toBe(false);
    });

    it('should not match when no labels are present', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/fix.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([labelRule], context);

      expect(result.matched).toBe(false);
    });
  });

  describe('User-specific approval requirements', () => {
    const userApprovalRule: Rule = {
      name: 'Requires specific approvers',
      require: {
        approvals: 2,
        users: ['lead-dev', 'security-reviewer'],
      },
    };

    it('should require specific users to approve', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['src/sensitive.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['random-user']),
      });

      const [result] = evaluateRules([userApprovalRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Awaiting approvals from specific users: lead-dev, security-reviewer')
      );
    });

    it('should track partial user approvals', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['src/sensitive.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['lead-dev', 'random-user']),
      });

      const [result] = evaluateRules([userApprovalRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Awaiting approvals from specific users: security-reviewer')
      );
    });

    it('should be satisfied when all required users approve', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['src/sensitive.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['lead-dev', 'security-reviewer']),
      });

      const [result] = evaluateRules([userApprovalRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).not.toContainEqual(
        expect.stringContaining('Awaiting approvals from specific users')
      );
    });
  });

  describe('Multiple rules evaluation', () => {
    const rules: Rule[] = [
      {
        name: 'Small change',
        if: { maxLocChanged: 10 },
        require: { approvals: 1 },
      },
      {
        name: 'Large change',
        if: { maxLocChanged: 1000 },
        require: { approvals: 2 },
      },
    ];

    it('should evaluate all rules and return results for each', () => {
      const context = createContext({
        totalLocChanged: 5,
        files: ['src/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const results = evaluateRules(rules, context);

      expect(results).toHaveLength(2);
      expect(results[0].matched).toBe(true); // Small change matches
      expect(results[1].matched).toBe(true); // Large change also matches (5 < 1000)
    });

    it('should show different approval requirements for different rules', () => {
      const context = createContext({
        totalLocChanged: 5,
        files: ['src/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const results = evaluateRules(rules, context);

      expect(results[0].approvalsRequired).toBe(1);
      expect(results[0].unmetReasons).toHaveLength(0); // 1 approval is enough

      expect(results[1].approvalsRequired).toBe(2);
      expect(results[1].unmetReasons).toContainEqual(
        expect.stringContaining('Missing 1 approval(s)')
      );
    });
  });

  describe('Rules with no conditions (always match)', () => {
    const catchAllRule: Rule = {
      name: 'Default rule',
      require: {
        approvals: 1,
      },
    };

    it('should match any PR', () => {
      const context = createContext({
        totalLocChanged: 500,
        files: ['anything.ts'],
        labels: [],
        author: 'anyone',
        approvals: new Set(),
      });

      const [result] = evaluateRules([catchAllRule], context);

      expect(result.matched).toBe(true);
    });
  });

  describe('Rules with team requirements', () => {
    const teamRequirementRule: Rule = {
      name: 'Team approval required',
      if: {
        paths: ['src/**'],
      },
      require: {
        approvals: 2,
        teams: ['platform-team', 'security-team'],
      },
    };

    it('should require approval from each team', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['src/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['alice', 'bob']),
        teamApprovals: new Map([
          ['platform-team', new Set(['alice'])],
          ['security-team', new Set()], // No approval from security-team
        ]),
      });

      const [result] = evaluateRules([teamRequirementRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContain('Awaiting approvals from teams: security-team.');
    });

    it('should be satisfied when all teams have approved', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['src/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['alice', 'bob']),
        teamApprovals: new Map([
          ['platform-team', new Set(['alice'])],
          ['security-team', new Set(['bob'])],
        ]),
      });

      const [result] = evaluateRules([teamRequirementRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toHaveLength(0);
    });

    it('should list all missing teams', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['src/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['charlie']), // Not a member of required teams
        teamApprovals: new Map([
          ['platform-team', new Set()],
          ['security-team', new Set()],
        ]),
      });

      const [result] = evaluateRules([teamRequirementRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContain('Missing 1 approval(s): 1/2 collected.');
      expect(result.unmetReasons).toContain('Awaiting approvals from teams: platform-team, security-team.');
    });
  });

  describe('Rules with no requirements', () => {
    const noRequirementsRule: Rule = {
      name: 'No requirements',
      if: {
        paths: ['docs/**'],
      },
    };

    it('should match but have no unmet reasons', () => {
      const context = createContext({
        totalLocChanged: 100,
        files: ['docs/README.md'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const [result] = evaluateRules([noRequirementsRule], context);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toHaveLength(0);
    });
  });

  describe('Rule priority', () => {
    const highPriorityRule: Rule = {
      name: 'Emergency hotfix',
      priority: 10,
      if: {
        labels: ['hotfix'],
      },
      require: {
        approvals: 1,
      },
    };

    const mediumPriorityRule: Rule = {
      name: 'Small changes',
      priority: 50,
      if: {
        maxLocChanged: 10,
      },
      require: {
        approvals: 2,
      },
    };

    const defaultPriorityRule: Rule = {
      name: 'Default policy',
      // priority: 100 (implicit)
      require: {
        approvals: 3,
      },
    };

    const anotherHighPriorityRule: Rule = {
      name: 'Critical infrastructure',
      priority: 10,
      if: {
        paths: ['infra/**'],
      },
      require: {
        approvals: 2,
      },
    };

    it('should enforce only highest priority rule when single rule matches', () => {
      const context = createContext({
        totalLocChanged: 5,
        files: ['src/app.ts'],
        labels: ['hotfix'],
        author: 'developer',
        approvals: new Set(),
      });

      const allEvaluations = evaluateRules([highPriorityRule, mediumPriorityRule, defaultPriorityRule], context);
      const filtered = filterByPriority(allEvaluations);
      const matched = filtered.filter(e => e.matched);

      expect(matched).toHaveLength(1);
      expect(matched[0].rule.name).toBe('Emergency hotfix');
      expect(matched[0].rule.priority).toBe(10);
    });

    it('should enforce multiple rules with same highest priority', () => {
      const context = createContext({
        totalLocChanged: 5,
        files: ['infra/config.yaml'],
        labels: ['hotfix'],
        author: 'developer',
        approvals: new Set(),
      });

      const allEvaluations = evaluateRules(
        [highPriorityRule, anotherHighPriorityRule, mediumPriorityRule, defaultPriorityRule],
        context
      );
      const filtered = filterByPriority(allEvaluations);
      const matched = filtered.filter(e => e.matched);

      expect(matched).toHaveLength(2);
      expect(matched.map(r => r.rule.name)).toContain('Emergency hotfix');
      expect(matched.map(r => r.rule.name)).toContain('Critical infrastructure');
      expect(matched.every(r => r.rule.priority === 10)).toBe(true);
    });

    it('should use default priority of 100 when priority is not specified', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const allEvaluations = evaluateRules([defaultPriorityRule], context);
      const filtered = filterByPriority(allEvaluations);
      const matched = filtered.filter(e => e.matched);

      expect(matched).toHaveLength(1);
      expect(matched[0].rule.name).toBe('Default policy');
    });

    it('should enforce all rules when all have same implicit priority', () => {
      const rule1: Rule = {
        name: 'Rule 1',
        if: { paths: ['src/**'] },
        require: { approvals: 1 },
      };

      const rule2: Rule = {
        name: 'Rule 2',
        if: { maxLocChanged: 100 },
        require: { approvals: 2 },
      };

      const context = createContext({
        totalLocChanged: 50,
        files: ['src/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(),
      });

      const allEvaluations = evaluateRules([rule1, rule2], context);
      const filtered = filterByPriority(allEvaluations);
      const matched = filtered.filter(e => e.matched);

      // Both should match since they have the same priority (100)
      expect(matched).toHaveLength(2);
      expect(matched.map(r => r.rule.name)).toContain('Rule 1');
      expect(matched.map(r => r.rule.name)).toContain('Rule 2');
    });

    it('should filter out lower priority matched rules', () => {
      const context = createContext({
        totalLocChanged: 5,
        files: ['src/app.ts'],
        labels: ['hotfix'],
        author: 'developer',
        approvals: new Set(),
      });

      // All three rules would match the context
      const allEvaluations = evaluateRules([highPriorityRule, mediumPriorityRule, defaultPriorityRule], context);
      const filtered = filterByPriority(allEvaluations);
      const matched = filtered.filter(e => e.matched);

      // Only the highest priority (10) should be enforced
      expect(matched).toHaveLength(1);
      expect(matched[0].rule.priority).toBe(10);
      
      // Medium and default priority rules should not be in matched
      expect(matched.map(r => r.rule.name)).not.toContain('Small changes');
      expect(matched.map(r => r.rule.name)).not.toContain('Default policy');
    });

    it('should include non-matched rules in filtered results for reporting', () => {
      const context = createContext({
        totalLocChanged: 5,
        files: ['src/app.ts'],
        labels: [], // No hotfix label, so high priority rule won't match
        author: 'developer',
        approvals: new Set(),
      });

      const allEvaluations = evaluateRules([highPriorityRule, mediumPriorityRule, defaultPriorityRule], context);
      const filtered = filterByPriority(allEvaluations);

      // Should have matched (medium priority) and non-matched rules
      expect(filtered.length).toBeGreaterThan(1);
      
      const matched = filtered.filter(e => e.matched);
      const notMatched = filtered.filter(e => !e.matched);
      
      expect(matched).toHaveLength(1);
      expect(matched[0].rule.name).toBe('Small changes');
      expect(notMatched.length).toBeGreaterThan(0);
    });
  });

  describe('Required checks', () => {
    const checkRequirementsRule: Rule = {
      name: 'Frontend changes need tests',
      if: {
        paths: ['src/frontend/**'],
      },
      require: {
        approvals: 1,
        checks: ['unit-tests', 'integration-tests'],
      },
    };

    it('should require checks when rule matches', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/frontend/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'unit-tests', status: 'completed', conclusion: 'success', passing: true },
          { name: 'integration-tests', status: 'completed', conclusion: 'success', passing: true },
          { name: 'other-check', status: 'completed', conclusion: 'success', passing: true },
        ],
      };

      const [result] = evaluateRules([checkRequirementsRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toHaveLength(0);
    });

    it('should report missing checks', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/frontend/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'unit-tests', status: 'completed', conclusion: 'success', passing: true },
          // integration-tests is missing
        ],
      };

      const [result] = evaluateRules([checkRequirementsRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Missing required checks: integration-tests')
      );
    });

    it('should report pending checks', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/frontend/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'unit-tests', status: 'completed', conclusion: 'success', passing: true },
          { name: 'integration-tests', status: 'in_progress', conclusion: undefined, passing: false },
        ],
      };

      const [result] = evaluateRules([checkRequirementsRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Pending required checks: integration-tests')
      );
    });

    it('should report failed checks', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/frontend/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'unit-tests', status: 'completed', conclusion: 'success', passing: true },
          { name: 'integration-tests', status: 'completed', conclusion: 'failure', passing: false },
        ],
      };

      const [result] = evaluateRules([checkRequirementsRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Failed required checks: integration-tests')
      );
    });

    it('should not require checks when rule does not match', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/backend/api.ts'], // Different path
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          // No checks at all
        ],
      };

      const [result] = evaluateRules([checkRequirementsRule], context, checkStatus);

      expect(result.matched).toBe(false);
      expect(result.unmetReasons).toHaveLength(0);
    });

    it('should work without checkStatus parameter (backward compatibility)', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/frontend/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      // Call without checkStatus parameter
      const [result] = evaluateRules([checkRequirementsRule], context);

      expect(result.matched).toBe(true);
      // Should not report check requirements if checkStatus is not provided
      expect(result.unmetReasons.some(r => r.includes('checks'))).toBe(false);
    });

    it('should handle multiple check issues', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['src/frontend/app.ts'],
        labels: [],
        author: 'developer',
        approvals: new Set(['reviewer1']),
      });

      const multiCheckRule: Rule = {
        name: 'Multiple checks required',
        if: {
          paths: ['src/frontend/**'],
        },
        require: {
          approvals: 1,
          checks: ['check-1', 'check-2', 'check-3', 'check-4'],
        },
      };

      const checkStatus = {
        checks: [
          { name: 'check-1', status: 'completed', conclusion: 'success', passing: true },
          { name: 'check-2', status: 'in_progress', conclusion: undefined, passing: false },
          { name: 'check-4', status: 'completed', conclusion: 'failure', passing: false },
          // check-3 is missing
        ],
      };

      const [result] = evaluateRules([multiCheckRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Missing required checks: check-3')
      );
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Pending required checks: check-2')
      );
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Failed required checks: check-4')
      );
    });

    it('should enable context-aware conditional checks', () => {
      const rules: Rule[] = [
        {
          name: 'Backend changes need backend tests',
          if: {
            paths: ['src/backend/**'],
          },
          require: {
            checks: ['backend-tests'],
          },
        },
        {
          name: 'Frontend changes need frontend tests',
          if: {
            paths: ['src/frontend/**'],
          },
          require: {
            checks: ['frontend-tests'],
          },
        },
      ];

      // Backend PR should only require backend tests
      const backendContext = createContext({
        files: ['src/backend/api.ts'],
      });

      const checkStatus = {
        checks: [
          { name: 'backend-tests', status: 'completed', conclusion: 'success', passing: true },
          // frontend-tests not required or present
        ],
      };

      const results = evaluateRules(rules, backendContext, checkStatus);
      const backendRule = results.find(r => r.rule.name === 'Backend changes need backend tests');

      expect(backendRule?.matched).toBe(true);
      expect(backendRule?.unmetReasons).toHaveLength(0);
    });
  });

  describe('Wildcard check patterns', () => {
    const wildcardRule: Rule = {
      name: 'Terraform changes',
      if: {
        paths: ['terraform/**'],
      },
      require: {
        approvals: 1,
        checks: ['Terraform Cloud/**'], // Wildcard pattern
      },
    };

    it('should match checks with wildcard patterns', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['terraform/main.tf'],
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'Terraform Cloud/project-a/workspace-1', status: 'completed', conclusion: 'success', passing: true },
          { name: 'Terraform Cloud/project-b/workspace-2', status: 'completed', conclusion: 'success', passing: true },
        ],
      };

      const [result] = evaluateRules([wildcardRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toHaveLength(0);
    });

    it('should report missing checks when no checks match wildcard', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['terraform/main.tf'],
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'other-check', status: 'completed', conclusion: 'success', passing: true },
        ],
      };

      const [result] = evaluateRules([wildcardRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Missing required checks: Terraform Cloud/**')
      );
    });

    it('should report failed checks matching wildcard pattern', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['terraform/main.tf'],
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'Terraform Cloud/infra/prod', status: 'completed', conclusion: 'success', passing: true },
          { name: 'Terraform Cloud/infra/staging', status: 'completed', conclusion: 'failure', passing: false },
        ],
      };

      const [result] = evaluateRules([wildcardRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Failed required checks: Terraform Cloud/infra/staging')
      );
    });

    it('should report pending checks matching wildcard pattern', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['terraform/main.tf'],
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'Terraform Cloud/infra/prod', status: 'in_progress', conclusion: undefined, passing: false },
        ],
      };

      const [result] = evaluateRules([wildcardRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Pending required checks: Terraform Cloud/infra/prod')
      );
    });

    it('should support multiple wildcard patterns', () => {
      const multiWildcardRule: Rule = {
        name: 'Multiple external checks',
        if: {
          paths: ['infra/**'],
        },
        require: {
          checks: ['Terraform Cloud/**', 'Vercel*'],
        },
      };

      const context = createContext({
        totalLocChanged: 50,
        files: ['infra/main.tf'],
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'Terraform Cloud/my-workspace', status: 'completed', conclusion: 'success', passing: true },
          { name: 'Vercel Deployment', status: 'completed', conclusion: 'success', passing: true },
        ],
      };

      const [result] = evaluateRules([multiWildcardRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toHaveLength(0);
    });

    it('should require all checks matching pattern to pass', () => {
      const context = createContext({
        totalLocChanged: 50,
        files: ['terraform/main.tf'],
        approvals: new Set(['reviewer1']),
      });

      const checkStatus = {
        checks: [
          { name: 'Terraform Cloud/workspace-1', status: 'completed', conclusion: 'success', passing: true },
          { name: 'Terraform Cloud/workspace-2', status: 'completed', conclusion: 'failure', passing: false },
          { name: 'Terraform Cloud/workspace-3', status: 'in_progress', conclusion: undefined, passing: false },
        ],
      };

      const [result] = evaluateRules([wildcardRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Failed required checks: Terraform Cloud/workspace-2')
      );
      expect(result.unmetReasons).toContainEqual(
        expect.stringContaining('Pending required checks: Terraform Cloud/workspace-3')
      );
    });

    it('should still support exact check name matching', () => {
      const exactMatchRule: Rule = {
        name: 'Exact check name',
        require: {
          checks: ['unit-tests'],
        },
      };

      const context = createContext({
        totalLocChanged: 50,
        files: ['src/app.ts'],
      });

      const checkStatus = {
        checks: [
          { name: 'unit-tests', status: 'completed', conclusion: 'success', passing: true },
        ],
      };

      const [result] = evaluateRules([exactMatchRule], context, checkStatus);

      expect(result.matched).toBe(true);
      expect(result.unmetReasons).toHaveLength(0);
    });
  });
});
