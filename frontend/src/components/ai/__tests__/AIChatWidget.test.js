import React, { act } from "react";
import { createRoot } from "react-dom/client";
import API from "../../../utils/api";
import { AIChatProvider } from "../AIChatWidget";
import AIChatWidget from "../AIChatWidget";

global.IS_REACT_ACT_ENVIRONMENT = true;
window.HTMLElement.prototype.scrollIntoView = jest.fn();

jest.mock("../../../utils/api", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
}));

jest.mock("../../../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 30, school_id: 1, role: "parent" },
  }),
}));

describe("AIChatWidget student selection", () => {
  let container;
  let root;

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    API.get.mockResolvedValue({
      data: [{ id: 23, name: "Synthetic Child", class: "5", section: "A" }],
    });
    API.post.mockResolvedValue({ data: { message: "Synthetic response" } });

    await act(async () => {
      root.render(
        <AIChatProvider>
          <AIChatWidget />
        </AIChatProvider>
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.clearAllMocks();
  });

  it("loads permitted options and sends the selected student in the chat request", async () => {
    expect(API.get).toHaveBeenCalledWith("/ai/students");

    await act(async () => {
      container.querySelector('button[aria-label="Open AI Assistant"]').click();
    });

    const selector = container.querySelector("#ai-chat-student");
    expect(selector).not.toBeNull();
    expect(Array.from(selector.options).map((option) => option.textContent)).toContain(
      "Synthetic Child · Class 5-A"
    );

    await act(async () => {
      selector.value = "23";
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const input = container.querySelector('textarea[aria-label="Message the AI Assistant"]');
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value"
      ).set;
      setValue.call(input, "Summarize attendance");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('button[aria-label="Send message"]').click();
    });

    expect(API.post).toHaveBeenCalledWith("/ai/chat", {
      message: "Summarize attendance",
      history: [],
      context: { scope: "student", student_id: "23" },
    });
  });
});
