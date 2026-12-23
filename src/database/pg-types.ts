import { types } from 'pg';

/**
 * A Postgres `date` (type 1082) is read as its `YYYY-MM-DD` text, never as a JavaScript Date in the
 * server's time zone. The API's dates are plain strings (AGENTS.md), including in raw queries.
 */
types.setTypeParser(1082, (value: string) => value);
