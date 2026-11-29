import { describe, expect, test } from "bun:test";
import { EXAMPLE_REQUEST, JOB_REQUEST_SCHEMA, bazaarExtension, serviceResource } from "../src/services/discovery";

describe("x402 Bazaar discovery metadata", () => {
  test("describes an absolute POST JSON endpoint", () => {
    const resource = serviceResource();
    expect(resource.url).toBe("https://www.jellyswarm.app/api/jobs");
    expect(resource.iconUrl.startsWith("https://")).toBe(true);
    expect(resource.serviceName).toBe("JellySwarm");
  });

  test("info matches the shape its schema requires", () => {
    const { info, schema } = bazaarExtension();
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(info.input.type).toBe(schema.properties.input.properties.type.const);
    expect(schema.properties.input.properties.method.enum).toContain(info.input.method);
    expect(schema.properties.input.properties.bodyType.enum).toContain(info.input.bodyType);
    for (const key of schema.properties.input.required) expect(info.input).toHaveProperty(key);
    expect(info.output.type).toBe("json");
  });

  test("the example request satisfies the request schema", () => {
    for (const key of JOB_REQUEST_SCHEMA.required) expect(EXAMPLE_REQUEST).toHaveProperty(key);
    expect(EXAMPLE_REQUEST.agentCount).toBeLessThanOrEqual(JOB_REQUEST_SCHEMA.properties.agentCount.maximum);
    expect(new RegExp(JOB_REQUEST_SCHEMA.properties.clientAddress.pattern).test(EXAMPLE_REQUEST.clientAddress)).toBe(true);
  });

  test("the schema uses no external references", () => {
    const text = JSON.stringify(bazaarExtension().schema);
    expect(text.includes('"$ref"')).toBe(false);
    expect(text.includes('"$id"')).toBe(false);
  });
});
