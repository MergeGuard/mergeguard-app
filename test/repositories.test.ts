import pino from 'pino';
import { AnalyticsSubjectEventRepository } from '../src/github/repositories/analytics-subject-event.repository';
import { RepositoryRepository } from '../src/github/repositories/repository.repository';
import { WebhookDeliveryRepository } from '../src/github/repositories/webhook-delivery.repository';
import type { DatabaseClient } from '../src/github/db-client';

const silentLogger = pino({ level: 'silent' });

function createMockDb(overrides: Partial<DatabaseClient> = {}): DatabaseClient {
  return {
    query: async () => [],
    one: async () => {
      throw new Error('Unexpected db.one call');
    },
    oneOrNone: async () => null,
    none: async () => undefined,
    tx: async (callback) => callback(createMockDb(overrides)),
    testConnection: async () => undefined,
    close: () => undefined,
    ...overrides,
  };
}

describe('RepositoryRepository', () => {
  it('returns wasCreated=true when the insert succeeds', async () => {
    const db = createMockDb({
      oneOrNone: async (sql: string) => {
        if (sql.includes('RETURNING id')) {
          return { id: 'repo-row' } as any;
        }
        return null as any;
      },
      one: async () => ({
        id: 'repo-row',
        org_id: 'org-1',
        github_repo_id: 99,
        name: 'test-owner/test-repo',
        default_branch: 'main',
        created_at: new Date('2026-01-01T00:00:00.000Z'),
      } as any),
    });

    const repository = new RepositoryRepository(db, silentLogger);
    const result = await repository.createOrGet({
      org_id: 'org-1',
      github_repo_id: 99,
      name: 'test-owner/test-repo',
      default_branch: 'main',
    });

    expect(result.wasCreated).toBe(true);
    expect(result.repository.name).toBe('test-owner/test-repo');
  });

});

describe('AnalyticsSubjectEventRepository', () => {
  it('records a subject event only once', async () => {
    let firstCall = true;
    const db = createMockDb({
      oneOrNone: async (sql: string) => {
        if (!sql.includes('INSERT INTO admin.analytics_subject_events')) {
          return null as any;
        }

        if (firstCall) {
          firstCall = false;
          return { id: 'repo-row' } as any;
        }

        return null as any;
      },
    });

    const repository = new AnalyticsSubjectEventRepository(db, silentLogger);

    await expect(repository.recordIfFirst({
      eventName: 'pull_request_enforced',
      subjectType: 'repository',
      subjectId: 'repo-row',
      githubInstallationId: 123,
      firstDeliveryId: 'delivery-1',
    })).resolves.toBe(true);
    await expect(repository.recordIfFirst({
      eventName: 'pull_request_enforced',
      subjectType: 'repository',
      subjectId: 'repo-row',
      githubInstallationId: 123,
      firstDeliveryId: 'delivery-2',
    })).resolves.toBe(false);
  });
});

describe('WebhookDeliveryRepository', () => {
  it('returns true for a new delivery and false for duplicates', async () => {
    let firstCall = true;
    const db = createMockDb({
      oneOrNone: async () => {
        if (firstCall) {
          firstCall = false;
          return { id: 'delivery-row' } as any;
        }

        return null as any;
      },
    });

    const repository = new WebhookDeliveryRepository(db, silentLogger);

    await expect(
      repository.recordIfNew({
        provider: 'github',
        deliveryId: 'delivery-1',
        eventType: 'pull_request',
        action: 'opened',
      })
    ).resolves.toBe(true);

    await expect(
      repository.recordIfNew({
        provider: 'github',
        deliveryId: 'delivery-1',
        eventType: 'pull_request',
        action: 'opened',
      })
    ).resolves.toBe(false);
  });
});
