import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const insertOne = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({ dbHelpers: { insertOne } }),
);

const { default: router } = await import("../api/routes/contact.js");
const contactRoute = router.stack.find(
  (layer) => layer.route?.path === "/",
).route;
const submit = contactRoute.stack.at(-1).handle;

async function callRoute(body) {
  const response = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
  await submit({ body, ip: "127.0.0.1", headers: {} }, response);
  return response;
}

describe("contact submission acknowledgment", () => {
  const message = {
    name: "Learner",
    email: "learner@example.test",
    message: "Synthetic message.",
  };
  beforeEach(() => insertOne.mockReset());

  it("only acknowledges an inquiry after persistence", async () => {
    insertOne.mockResolvedValue({ id: 41 });
    expect((await callRoute(message)).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true }),
    );
    expect(insertOne).toHaveBeenCalledWith(
      "activityLogs",
      expect.objectContaining({ activityType: "contact_inquiry" }),
    );
  });

  it("reports failure if saving rejects or returns no inserted row", async () => {
    insertOne
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockResolvedValueOnce(null);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await callRoute(message);
      expect(response.status).toHaveBeenCalledWith(503);
      expect(response.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false }),
      );
    }
  });

  it("rejects empty messages without logging a contact record", async () => {
    const response = await callRoute({ ...message, message: "\t " });
    expect(response.status).toHaveBeenCalledWith(400);
    expect(insertOne).not.toHaveBeenCalled();
  });
});
