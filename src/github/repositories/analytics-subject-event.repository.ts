import { DatabaseClient } from '../db-client';
import { Logger } from '../../logger';

export interface RecordAnalyticsSubjectEventInput {
  eventName: string;
  subjectType: string;
  subjectId: string;
  githubInstallationId?: number | null;
  firstDeliveryId?: string | null;
}

export class AnalyticsSubjectEventRepository {
  constructor(
    private db: DatabaseClient,
    private logger: Logger,
  ) {}

  async recordIfFirst(input: RecordAnalyticsSubjectEventInput): Promise<boolean> {
    this.logger.debug({ input }, 'Recording analytics subject event');

    const result = await this.db.oneOrNone<{ id: string }>(
      `INSERT INTO admin.analytics_subject_events (
         id, event_name, subject_type, subject_id, github_installation_id, first_delivery_id
       )
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)
       ON CONFLICT (event_name, subject_type, subject_id) DO NOTHING
       RETURNING id`,
      [
        input.eventName,
        input.subjectType,
        input.subjectId,
        input.githubInstallationId ?? null,
        input.firstDeliveryId ?? null,
      ]
    );

    return result !== null;
  }
}
