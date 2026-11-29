import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import request from "supertest";
import { app } from "../src/app";
import { pool } from "../src/db";
import { migrate } from "../src/db/migrate";
import { claimJob } from "../src/services/agents";
import { consumeRateLimit } from "../src/services/rate-limit";
import { retryFailedPayout } from "../src/services/settlements";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbDescribe = enabled ? describe : describe.skip;
const jobIds: string[] = [];

dbDescribe("PostgreSQL safety integration", () => {
  beforeAll(async () => {
    await migrate();
  });

  afterAll(async () => {
    if (jobIds.length) await pool.query("DELETE FROM swarm_jobs WHERE id = ANY($1::char(64)[])", [jobIds]);
    await pool.end();
  });

  test("a queued job can be leased by only one worker", async () => {
    const id = randomBytes(32).toString("hex");
    jobIds.push(id);
    await pool.query(
      `INSERT INTO swarm_jobs (id, client_address, task, agent_count, amount_base_units, status)
       VALUES ($1, $2, $3, 1, 300000, 'queued')`,
      [id, "0xB64e1dB47748784E9D3fE125aa09D4Edb6163653", "integration lease test"],
    );

    const [first, second] = await Promise.all([claimJob(id, "worker-a"), claimJob(id, "worker-b")]);
    expect([first, second].filter(Boolean)).toHaveLength(1);
    const stored = await pool.query<{ lease_owner: string; lease_attempts: number }>(
      "SELECT lease_owner, lease_attempts FROM swarm_jobs WHERE id = $1",
      [id],
    );
    expect(["worker-a", "worker-b"]).toContain(stored.rows[0]?.lease_owner);
    expect(stored.rows[0]?.lease_attempts).toBe(1);
  });

  test("run timeline returns agent events in chronological order", async () => {
    const id = randomBytes(32).toString("hex");
    jobIds.push(id);
    await pool.query(
      `INSERT INTO swarm_jobs (id, client_address, task, agent_count, amount_base_units, status)
       VALUES ($1, $2, $3, 1, 300000, 'running')`,
      [id, "0xB64e1dB47748784E9D3fE125aa09D4Edb6163653", "integration timeline test"],
    );
    await pool.query("INSERT INTO swarm_job_agents (job_id, agent_number, status) VALUES ($1, 1, 'running')", [id]);
    await pool.query(
      `INSERT INTO swarm_agent_events (job_id, agent_number, event_type, attempt_count, created_at)
       VALUES ($1, 1, 'started', 1, '2026-01-01T00:00:02Z'),
              ($1, 1, 'queued', 0, '2026-01-01T00:00:01Z')`,
      [id],
    );

    const oldKey = process.env.MASTER_API_KEY;
    process.env.MASTER_API_KEY = "timeline-test-key";
    try {
      const response = await request(app).get(`/jobs/${id}/timeline`).set("x-api-key", "timeline-test-key");
      expect(response.status).toBe(200);
      expect(response.body.available).toBe(true);
      expect(response.body.events.map((event: { type: string }) => event.type)).toEqual(["queued", "started"]);
      expect(response.body.events[1]).toMatchObject({ agentNumber: 1, attempt: 1, type: "started" });
    } finally {
      if (oldKey === undefined) delete process.env.MASTER_API_KEY;
      else process.env.MASTER_API_KEY = oldKey;
    }
  });

  test("perspective mode saves and exposes balanced agent assignments", async () => {
    const id = randomBytes(32).toString("hex");
    jobIds.push(id);
    await pool.query(
      `INSERT INTO swarm_jobs (id, client_address, task, agent_count, amount_base_units, status, perspective_mode)
       VALUES ($1, $2, $3, 3, 900000, 'running', 'diverse')`,
      [id, "0xB64e1dB47748784E9D3fE125aa09D4Edb6163653", "integration perspective test"],
    );
    await pool.query(
      `INSERT INTO swarm_job_agents (job_id, agent_number, status, perspective)
       SELECT $1, n, 'queued', CASE ((n - 1) % 3)
         WHEN 0 THEN 'investor' WHEN 1 THEN 'skeptic' WHEN 2 THEN 'user' END
       FROM generate_series(1, 3) AS n`,
      [id],
    );

    const oldKey = process.env.MASTER_API_KEY;
    process.env.MASTER_API_KEY = "perspective-test-key";
    try {
      const [job, agents] = await Promise.all([
        request(app).get(`/jobs/${id}`).set("x-api-key", "perspective-test-key"),
        request(app).get(`/jobs/${id}/agents`).set("x-api-key", "perspective-test-key"),
      ]);
      expect(job.status).toBe(200);
      expect(job.body.perspectiveMode).toBe("diverse");
      expect(agents.body.agents.map((agent: { perspective: string }) => agent.perspective)).toEqual(["investor", "skeptic", "user"]);
    } finally {
      if (oldKey === undefined) delete process.env.MASTER_API_KEY;
      else process.env.MASTER_API_KEY = oldKey;
    }
  });

  test("rate limits count requests atomically for one visitor bucket", async () => {
    const visitor = randomUUID();
    expect(await consumeRateLimit("db-integration", visitor, 1)).toBe(true);
    expect(await consumeRateLimit("db-integration", visitor, 1)).toBe(false);
  });

  test("a treasury-authorized retry retires the failed hash and restores the payout queue", async () => {
    const id = randomBytes(32).toString("hex");
    const oldHash = `0x${"a".repeat(64)}`;
    jobIds.push(id);
    await pool.query(
      `INSERT INTO swarm_jobs (id, client_address, task, agent_count, amount_base_units, status)
       VALUES ($1, $2, $3, 1, 300000, 'payout_failed')`,
      [id, "0xB64e1dB47748784E9D3fE125aa09D4Edb6163653", "integration payout retry test"],
    );
    await pool.query(
      `INSERT INTO swarm_payouts (job_id, kind, recipient, amount_base_units, status, nonce, transaction_hash)
       VALUES ($1, 'treasury', $2, 300000, 'failed', 900001, $3)`,
      [id, "0xd6E61184696D4A8c08aB0bbFEACfE38b32517d2a", oldHash],
    );

    expect(await retryFailedPayout(id, "treasury", oldHash, `0x${"b".repeat(130)}`)).toBe(true);
    const [job, payout] = await Promise.all([
      pool.query<{ status: string }>("SELECT status FROM swarm_jobs WHERE id = $1", [id]),
      pool.query<{ status: string; transaction_hash: string | null; nonce: string | null; abandoned_hashes: string[]; retry_signature: string }>(
        "SELECT status, transaction_hash, nonce, abandoned_hashes, retry_signature FROM swarm_payouts WHERE job_id = $1 AND kind = 'treasury'",
        [id],
      ),
    ]);
    expect(job.rows[0]?.status).toBe("payout_pending");
    expect(payout.rows[0]?.status).toBe("prepared");
    expect(payout.rows[0]?.transaction_hash).toBeNull();
    expect(payout.rows[0]?.nonce).toBeNull();
    expect(payout.rows[0]?.abandoned_hashes).toContain(oldHash);
  });
});
