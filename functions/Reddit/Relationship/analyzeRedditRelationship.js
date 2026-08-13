"use strict";

const {
  createHash,
} = require("node:crypto");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  FieldValue,
  getFirestore,
} = require("firebase-admin/firestore");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  logger,
} = require("firebase-functions");

const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";

const MAX_MESSAGES = 500;
const MAX_MESSAGE_LENGTH = 6000;
const MAX_TOTAL_CONVERSATION_CHARACTERS = 120000;

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function getRequiredString(
  value,
  fieldName,
  maxLength,
) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is required.`,
    );
  }

  const normalized = value.trim();

  if (normalized.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function getOptionalString(
  value,
  fieldName,
  maxLength,
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  if (typeof value !== "string") {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be a string.`,
    );
  }

  const normalized = value.trim();

  if (!normalized) {
    return null;
  }

  if (normalized.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function normalizeRedditUsername(value) {
  const username = getRequiredString(
    value,
    "redditUsername",
    100,
  )
    .replace(/^u\//i, "")
    .trim();

  if (
    !username ||
    username === "[deleted]" ||
    username === "AutoModerator"
  ) {
    throw new HttpsError(
      "invalid-argument",
      "redditUsername is invalid.",
    );
  }

  return username;
}

function profileDocumentId(username) {
  return createHash("sha256")
    .update(
      normalizeRedditUsername(username)
        .toLowerCase(),
    )
    .digest("hex");
}

function normalizeRelationshipTags(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const tags = [];
  const seen = new Set();

  for (const item of value) {
    if (typeof item !== "string") {
      continue;
    }

    const tag = item
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 60);

    const key = tag.toLowerCase();

    if (!tag || seen.has(key)) {
      continue;
    }

    seen.add(key);
    tags.push(tag);

    if (tags.length === 3) {
      break;
    }
  }

  return tags;
}

function normalizeTimestamp(value) {
  if (!value) {
    return null;
  }

  if (
    typeof value?.toDate === "function"
  ) {
    return value.toDate().toISOString();
  }

  if (
    typeof value === "string" ||
    typeof value === "number"
  ) {
    const date = new Date(value);

    if (!Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }

  if (
    typeof value === "object" &&
    Number.isFinite(Number(value.seconds))
  ) {
    return new Date(
      Number(value.seconds) * 1000,
    ).toISOString();
  }

  return null;
}

function normalizeDirection(
  message,
  redditUsername,
) {
  const rawDirection =
    message.direction ||
    message.messageDirection ||
    message.type ||
    "";

  const normalizedDirection =
    typeof rawDirection === "string"
      ? rawDirection.toLowerCase()
      : "";

  if (
    normalizedDirection.includes("out") ||
    normalizedDirection.includes("sent")
  ) {
    return "outbound";
  }

  if (
    normalizedDirection.includes("in") ||
    normalizedDirection.includes("received")
  ) {
    return "inbound";
  }

  const sender =
    message.senderUsername ||
    message.sender ||
    message.author ||
    message.from ||
    null;

  if (
    typeof sender === "string" &&
    sender
      .replace(/^u\//i, "")
      .trim()
      .toLowerCase() ===
      redditUsername.toLowerCase()
  ) {
    return "inbound";
  }

  return "outbound";
}

function normalizeMessage(
  message,
  redditUsername,
  index,
) {
  if (!message || typeof message !== "object") {
    return null;
  }

  const textCandidates = [
    message.text,
    message.body,
    message.content,
    message.message,
    message.messageText,
  ];

  const text = textCandidates.find(
    (value) =>
      typeof value === "string" &&
      value.trim(),
  );

  if (!text) {
    return null;
  }

  const normalizedText = text
    .trim()
    .slice(0, MAX_MESSAGE_LENGTH);

  if (!normalizedText) {
    return null;
  }

  const timestamp = normalizeTimestamp(
    message.createdAt ||
    message.sentAt ||
    message.timestamp ||
    message.createdUtc ||
    message.created_utc ||
    message.date,
  );

  return {
    id:
      typeof message.id === "string"
        ? message.id
        : `message_${index}`,
    direction: normalizeDirection(
      message,
      redditUsername,
    ),
    sender:
      typeof message.senderUsername === "string"
        ? message.senderUsername
        : typeof message.sender === "string"
          ? message.sender
          : typeof message.author === "string"
            ? message.author
            : null,
    timestamp,
    text: normalizedText,
  };
}

function sortMessages(messages) {
  return [...messages].sort((first, second) => {
    const firstTime = first.timestamp
      ? Date.parse(first.timestamp)
      : 0;

    const secondTime = second.timestamp
      ? Date.parse(second.timestamp)
      : 0;

    return firstTime - secondTime;
  });
}

function limitConversationSize(messages) {
  const limited = [];
  let totalCharacters = 0;

  for (
    let index = messages.length - 1;
    index >= 0;
    index -= 1
  ) {
    const message = messages[index];
    const nextSize =
      totalCharacters + message.text.length;

    if (
      nextSize >
      MAX_TOTAL_CONVERSATION_CHARACTERS
    ) {
      break;
    }

    limited.push(message);
    totalCharacters = nextSize;

    if (limited.length >= MAX_MESSAGES) {
      break;
    }
  }

  return limited.reverse();
}

async function findRedditChat({
  uid,
  relationshipId,
  redditUsername,
}) {
  const chatsRef = db
    .collection("users")
    .doc(uid)
    .collection("redditChats");

  // The relationship page ID is often the Reddit chat document ID.
  const directChatSnapshot = await chatsRef
    .doc(relationshipId)
    .get();

  if (directChatSnapshot.exists) {
    return directChatSnapshot;
  }

  const usernameCandidates = [
    redditUsername,
    `u/${redditUsername}`,
  ];

  const lookupFields = [
    "participantName",
    "participantId",
    "redditUsername",
    "username",
  ];

  for (const field of lookupFields) {
    for (const username of usernameCandidates) {
      const snapshot = await chatsRef
        .where(field, "==", username)
        .limit(1)
        .get();

      if (!snapshot.empty) {
        return snapshot.docs[0];
      }
    }
  }

  return null;
}

async function loadRelationshipMessages({
  uid,
  relationshipId,
  redditUsername,
}) {
  const relationshipRef = db
    .collection("users")
    .doc(uid)
    .collection("relationships")
    .doc(relationshipId);

  const relationshipSnapshot =
    await relationshipRef.get();

  const relationship = relationshipSnapshot.exists
    ? relationshipSnapshot.data() || {}
    : {
        redditUsername,
        username: redditUsername,
        displayName: redditUsername,
        platform: "reddit",
        source: "reddit",
      };

  const chatSnapshot = await findRedditChat({
    uid,
    relationshipId,
    redditUsername,
  });

  if (!chatSnapshot) {
    throw new HttpsError(
      "not-found",
      `No Reddit DM conversation was found for u/${redditUsername}.`,
    );
  }

  const messagesSnapshot = await chatSnapshot.ref
    .collection("messages")
    .limit(MAX_MESSAGES)
    .get();

  const normalizedMessages =
    messagesSnapshot.docs
      .map((document, index) =>
        normalizeMessage(
          {
            id: document.id,
            ...document.data(),
          },
          redditUsername,
          index,
        ),
      )
      .filter(Boolean);

  return {
    relationshipRef,
    relationship: {
      id: relationshipId,
      ...relationship,
      redditChatId: chatSnapshot.id,
    },
    redditChatId: chatSnapshot.id,
    messages: limitConversationSize(
      sortMessages(normalizedMessages),
    ),
  };
}

function buildConversationTranscript(
  messages,
  signedInUserName,
) {
  return messages
    .map((message) => {
      const speaker =
        message.direction === "inbound"
          ? "Relationship"
          : signedInUserName;

      const timestamp = message.timestamp
        ? ` [${message.timestamp}]`
        : "";

      return `${speaker}${timestamp}: ${message.text}`;
    })
    .join("\n\n");
}

function hasClearBusinessEngagement(
  transcript,
) {
  const normalized = String(
    transcript || "",
  ).toLowerCase();

  // This does not choose the tags. It only determines whether the contact
  // clearly engaged with a business/product/service discussion, so a
  // tags-only AI pass is justified.
  return /(?:deliverables?|pricing|price|cost|website|examples?|case studies?|demo|campaign|service|implementation|proposal|quote|package|trial|test|product|platform|features?|integration|next steps?)/i.test(
    normalized,
  );
}

async function generateRelationshipTagsWithOpenAI({
  openAiApiKey,
  redditUsername,
  relationship,
  transcript,
}) {
  const response = await fetch(
    OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${openAiApiKey}`,
        "Content-Type":
          "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5-mini",
        store: false,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "Generate one to three concise Title Case business-category tags for this CRM relationship.",
                  "Use the complete conversation, not only the contact's final reply.",
                  "The signed-in user's outgoing message may identify the offered product, service, market, or business topic when the contact clearly engages with it by asking about deliverables, pricing, examples, case studies, a demo, implementation, a website, or next steps.",
                  "Do not claim that the contact works in the discussed field unless the contact explicitly says so.",
                  "Do not generate role, relationship stage, intent, action, or CRM workflow tags.",
                  "Never use tags such as Potential Customer, Interested, Replied, Asked About Pricing, Follow Up, or Website Shared.",
                  "Tags must be dynamic and evidence-based, not selected from a fixed taxonomy.",
                  "Return JSON only.",
                ].join(" "),
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: JSON.stringify({
                  redditUsername,
                  relationship: {
                    name:
                      relationship.name ||
                      relationship.displayName ||
                      redditUsername,
                    existingSummary:
                      relationship.relationshipSummary ||
                      relationship.summary ||
                      null,
                    existingContactDetails: {
                      fullName:
                        relationship.fullName ||
                        relationship.name ||
                        relationship.displayName ||
                        null,
                      email:
                        relationship.email ||
                        relationship.primaryEmail ||
                        relationship.contactEmail ||
                        null,
                      phone:
                        relationship.phone ||
                        relationship.phoneNumber ||
                        null,
                      company:
                        relationship.company ||
                        relationship.companyName ||
                        null,
                      website:
                        relationship.website ||
                        relationship.websiteUrl ||
                        null,
                      role:
                        relationship.role ||
                        relationship.jobTitle ||
                        relationship.title ||
                        null,
                      location:
                        relationship.location ||
                        null,
                    },
                  },
                  conversation:
                    transcript,
                }),
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name:
              "relationship_business_tags",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                tags: {
                  type: "array",
                  minItems: 1,
                  maxItems: 3,
                  items: {
                    type: "string",
                  },
                },
              },
              required: ["tags"],
            },
          },
        },
      }),
    },
  );

  const rawBody =
    await response.text();

  let body = null;

  try {
    body = rawBody
      ? JSON.parse(rawBody)
      : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const outputText =
    typeof body?.output_text ===
    "string"
      ? body.output_text
      : body?.output
          ?.flatMap(
            (item) =>
              item?.content || [],
          )
          ?.find(
            (item) =>
              item?.type ===
              "output_text",
          )
          ?.text;

  if (!outputText) {
    throw new Error(
      "OpenAI did not return relationship tags.",
    );
  }

  const result =
    JSON.parse(outputText);

  return normalizeRelationshipTags(
    result.tags,
  );
}

async function analyzeRelationshipWithOpenAI({
  openAiApiKey,
  redditUsername,
  relationship,
  messages,
  signedInUserName,
}) {
  const transcript =
    buildConversationTranscript(
      messages,
      signedInUserName,
    );

  const response = await fetch(
    OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${openAiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5-mini",
        store: false,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "You analyze a complete business relationship conversation for Bantico, a conversation-first CRM.",
                  "Use only evidence present in the supplied relationship record and conversation.",
                  "Do not invent identity, company, role, promises, interests, intent, relationship stage, or next actions.",
                  "Clearly distinguish what the relationship said from what the signed-in user said.",
                  "Identify commitments made by either side.",
                  `The signed-in user's name is "${signedInUserName}". Use this name in prose instead of saying "the Bantico user", "the user", or "User".`,
                  "The relationship summary should explain who this person appears to be, what the relationship is about, and how it developed.",
                  "The current relationship state should describe the present status using cautious language.",
                  "The suggested next action must be concrete, useful, and directly supported by the conversation.",
                  "The suggested message must sound natural, personalized, concise, and must not claim anything unsupported.",
                  "Generate zero to three concise Title Case business-category tags from the complete relationship conversation.",
                  "Tags may describe the contact's own professional domain when the contact states it, or the product, service, market, or business topic actively discussed in the relationship.",
                  "The signed-in user's outgoing message may establish the offered business topic only when the relationship's reply clearly engages with it by asking about deliverables, pricing, examples, a demo, implementation, or next steps.",
                  "Never use the signed-in user's outgoing claims to infer the relationship's profession, company, identity, or personal facts.",
                  "Do not create role, stage, intent, action, or CRM workflow tags. Do not use tags such as Potential Customer, Interested, Replied, Asked About Pricing, Follow Up, or Website Shared.",
                  "Tags must be dynamic and evidence-based, not selected from a fixed taxonomy.",
                  "Example: when the offer concerns UGC-style TikTok and Instagram campaign services and the relationship asks for deliverables and case studies, suitable tags include Social Media Marketing, UGC Content, and TikTok Marketing.",
                  "Extract structured contact details only when the relationship explicitly shared them or they are unambiguously stated in the relationship's own messages.",
                  "Never copy the signed-in user's own email, phone, company, website, name, role, or location from outgoing messages into the relationship's contact details.",
                  "For contactDetails, return null for every unknown field. Do not infer an email, phone number, company, website, role, location, or real name from the Reddit username.",
                  "If there is not enough evidence for a field, return an empty array, null, or a cautious statement.",
                ].join(" "),
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: JSON.stringify({
                  redditUsername,
                  signedInUserName,
                  relationship: {
                    name:
                      relationship.name ||
                      relationship.displayName ||
                      redditUsername,
                    stage:
                      relationship.stage ||
                      null,
                    source:
                      relationship.source ||
                      "Reddit",
                    existingSummary:
                      relationship.relationshipSummary ||
                      relationship.summary ||
                      null,
                  },
                  conversation: transcript,
                }),
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "relationship_analysis",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                relationshipSummary: {
                  type: "string",
                },
                whoTheyAre: {
                  anyOf: [
                    { type: "string" },
                    { type: "null" },
                  ],
                },
                contactDetails: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    fullName: {
                      anyOf: [
                        { type: "string" },
                        { type: "null" },
                      ],
                    },
                    email: {
                      anyOf: [
                        { type: "string" },
                        { type: "null" },
                      ],
                    },
                    phone: {
                      anyOf: [
                        { type: "string" },
                        { type: "null" },
                      ],
                    },
                    company: {
                      anyOf: [
                        { type: "string" },
                        { type: "null" },
                      ],
                    },
                    website: {
                      anyOf: [
                        { type: "string" },
                        { type: "null" },
                      ],
                    },
                    role: {
                      anyOf: [
                        { type: "string" },
                        { type: "null" },
                      ],
                    },
                    location: {
                      anyOf: [
                        { type: "string" },
                        { type: "null" },
                      ],
                    },
                  },
                  required: [
                    "fullName",
                    "email",
                    "phone",
                    "company",
                    "website",
                    "role",
                    "location",
                  ],
                },
                tags: {
                  type: "array",
                  maxItems: 3,
                  items: {
                    type: "string",
                  },
                },
                whatTheyCareAbout: {
                  type: "array",
                  items: {
                    type: "string",
                  },
                },
                goals: {
                  type: "array",
                  items: {
                    type: "string",
                  },
                },
                painPoints: {
                  type: "array",
                  items: {
                    type: "string",
                  },
                },
                promisesByUser: {
                  type: "array",
                  items: {
                    type: "string",
                  },
                },
                promisesByRelationship: {
                  type: "array",
                  items: {
                    type: "string",
                  },
                },
                importantFacts: {
                  type: "array",
                  items: {
                    type: "string",
                  },
                },
                currentRelationshipState: {
                  type: "string",
                },
                relationshipStage: {
                  type: "string",
                  enum: [
                    "unknown",
                    "new",
                    "exploring",
                    "interested",
                    "early_tester",
                    "active",
                    "waiting_on_user",
                    "waiting_on_relationship",
                    "follow_up_due",
                    "inactive",
                    "closed",
                  ],
                },
                nextStep: {
                  type: "string",
                },
                nextStepReason: {
                  type: "string",
                },
                suggestedMessage: {
                  type: "string",
                },
                confidence: {
                  type: "integer",
                  minimum: 0,
                  maximum: 100,
                },
                evidence: {
                  type: "array",
                  maxItems: 12,
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      fact: {
                        type: "string",
                      },
                      sourceText: {
                        type: "string",
                      },
                      speaker: {
                        type: "string",
                        enum: [
                          "user",
                          "relationship",
                        ],
                      },
                    },
                    required: [
                      "fact",
                      "sourceText",
                      "speaker",
                    ],
                  },
                },
              },
              required: [
                "relationshipSummary",
                "whoTheyAre",
                "contactDetails",
                "tags",
                "whatTheyCareAbout",
                "goals",
                "painPoints",
                "promisesByUser",
                "promisesByRelationship",
                "importantFacts",
                "currentRelationshipState",
                "relationshipStage",
                "nextStep",
                "nextStepReason",
                "suggestedMessage",
                "confidence",
                "evidence",
              ],
            },
          },
        },
      }),
    },
  );

  const rawBody = await response.text();

  let body = null;

  try {
    body = rawBody
      ? JSON.parse(rawBody)
      : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const outputText =
    typeof body?.output_text === "string"
      ? body.output_text
      : body?.output
          ?.flatMap(
            (item) => item?.content || [],
          )
          ?.find(
            (item) =>
              item?.type === "output_text",
          )
          ?.text;

  if (!outputText) {
    throw new Error(
      "OpenAI did not return a relationship analysis.",
    );
  }

  const analysis =
    JSON.parse(outputText);

  let tags =
    normalizeRelationshipTags(
      analysis.tags,
    );

  if (
    tags.length === 0 &&
    hasClearBusinessEngagement(
      transcript,
    )
  ) {
    tags =
      await generateRelationshipTagsWithOpenAI({
        openAiApiKey,
        redditUsername,
        relationship,
        transcript,
      });
  }

  return {
    ...analysis,
    tags,
  };
}

function cleanAiContactValue(value, maxLength = 500) {
  if (typeof value !== "string") {
    return null;
  }

  const cleaned = value.trim();

  if (!cleaned) {
    return null;
  }

  return cleaned.slice(0, maxLength);
}

function normalizeAiEmail(value) {
  const email = cleanAiContactValue(value, 254);

  if (!email) {
    return null;
  }

  const normalized = email.toLowerCase();

  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      normalized,
    )
  ) {
    return null;
  }

  return normalized;
}

function normalizeAiContactDetails(value) {
  const contact =
    value && typeof value === "object"
      ? value
      : {};

  return {
    fullName:
      cleanAiContactValue(
        contact.fullName,
        200,
      ),
    email:
      normalizeAiEmail(
        contact.email,
      ),
    phone:
      cleanAiContactValue(
        contact.phone,
        100,
      ),
    company:
      cleanAiContactValue(
        contact.company,
        200,
      ),
    website:
      cleanAiContactValue(
        contact.website,
        500,
      ),
    role:
      cleanAiContactValue(
        contact.role,
        200,
      ),
    location:
      cleanAiContactValue(
        contact.location,
        200,
      ),
  };
}

function buildAiContactPatch(
  relationship,
  contactDetails,
) {
  const patch = {};

  /*
   * AI may enrich empty relationship fields, but it must not silently replace
   * contact details that the user already saved manually or that Bantico
   * previously confirmed.
   */
  if (
    contactDetails.fullName &&
    !(
      relationship.fullName ||
      relationship.personName
    )
  ) {
    patch.fullName =
      contactDetails.fullName;
    patch.personName =
      contactDetails.fullName;
  }

  if (
    contactDetails.email &&
    !(
      relationship.email ||
      relationship.primaryEmail ||
      relationship.contactEmail
    )
  ) {
    patch.email =
      contactDetails.email;
    patch.primaryEmail =
      contactDetails.email;
    patch.emailSource =
      "ai_reddit_relationship_analysis";
  }

  if (
    contactDetails.phone &&
    !(
      relationship.phone ||
      relationship.phoneNumber
    )
  ) {
    patch.phone =
      contactDetails.phone;
  }

  if (
    contactDetails.company &&
    !(
      relationship.company ||
      relationship.companyName
    )
  ) {
    patch.company =
      contactDetails.company;
  }

  if (
    contactDetails.website &&
    !(
      relationship.website ||
      relationship.websiteUrl
    )
  ) {
    patch.website =
      contactDetails.website;
  }

  if (
    contactDetails.role &&
    !(
      relationship.role ||
      relationship.jobTitle ||
      relationship.title
    )
  ) {
    patch.role =
      contactDetails.role;
  }

  if (
    contactDetails.location &&
    !relationship.location
  ) {
    patch.location =
      contactDetails.location;
  }

  if (Object.keys(patch).length > 0) {
    patch.contactDetailsSource =
      "openai_reddit_relationship_analysis";
    patch.contactDetailsUpdatedAt =
      FieldValue.serverTimestamp();
  }

  return patch;
}


const analyzeRedditRelationship = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 180,
    memory: "1GiB",
    maxInstances: 10,
    secrets: [OPENAI_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to analyze a relationship.",
      );
    }

    const uid = request.auth.uid;

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const relationshipId =
      getRequiredString(
        data.relationshipId,
        "relationshipId",
        300,
      );

    const redditUsername =
      normalizeRedditUsername(
        data.redditUsername,
      );

    const forceRefresh =
      data.forceRefresh === true;

    const signedInUserName =
      getOptionalString(
        data.signedInUserName,
        "signedInUserName",
        160,
      ) ||
      request.auth.token.name ||
      request.auth.token.email ||
      "You";

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The OPENAI_API_KEY Firebase secret is missing.",
      );
    }

    const {
      relationshipRef,
      relationship,
      redditChatId,
      messages,
    } = await loadRelationshipMessages({
      uid,
      relationshipId,
      redditUsername,
    });

    if (messages.length === 0) {
      throw new HttpsError(
        "failed-precondition",
        "No synced Reddit messages were found for this relationship.",
      );
    }

    const existingAnalysis =
      relationship.aiRelationshipAnalysis;

    if (
      !forceRefresh &&
      existingAnalysis &&
      existingAnalysis.analysisVersion === 4 &&
      existingAnalysis.messageCount ===
        messages.length &&
      existingAnalysis.analysis &&
      Array.isArray(
        existingAnalysis.analysis.tags,
      )
    ) {
      return {
        success: true,
        cached: true,
        relationshipId,
        redditUsername,
        redditChatId,
        messageCount: messages.length,
        analysis:
          existingAnalysis.analysis,
      };
    }

    try {
      const analysis =
        await analyzeRelationshipWithOpenAI({
          openAiApiKey,
          redditUsername,
          relationship,
          messages,
          signedInUserName,
        });

      const contactDetails =
        normalizeAiContactDetails(
          analysis.contactDetails,
        );

      analysis.contactDetails =
        contactDetails;

      const contactPatch =
        buildAiContactPatch(
          relationship,
          contactDetails,
        );

      const analysisPayload = {
        provider: "openai",
        model: "gpt-5-mini",
        analysisVersion: 4,
        platform: "reddit",
        redditUsername,
        redditChatId,
        messageCount: messages.length,
        analysis,
        analyzedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      };

      const tags =
        normalizeRelationshipTags(
          analysis.tags,
        );

      analysis.tags = tags;
      analysisPayload.analysis.tags = tags;

      const chatRef = db
        .collection("users")
        .doc(uid)
        .collection("redditChats")
        .doc(redditChatId);

      const redditProfileRef = db
        .collection("users")
        .doc(uid)
        .collection("redditProfiles")
        .doc(
          profileDocumentId(
            redditUsername,
          ),
        );

      const relationshipPatch = {
        ...contactPatch,
        relationshipSummary:
          analysis.relationshipSummary,
        whoTheyAre:
          analysis.whoTheyAre,
        tags,
        industryTags: tags,
        whatTheyCareAbout:
          analysis.whatTheyCareAbout,
        currentRelationshipState:
          analysis.currentRelationshipState,
        relationshipStage:
          analysis.relationshipStage,
        nextStep:
          analysis.nextStep,
        nextStepReason:
          analysis.nextStepReason,
        suggestedMessage:
          analysis.suggestedMessage,
        aiRelationshipAnalysis:
          analysisPayload,
        profileAnalysis: {
          whoTheyAre:
            analysis.whoTheyAre,
          tags,
          summary:
            analysis.relationshipSummary,
          confidence:
            Number(
              analysis.confidence,
            ) / 100,
          evidence:
            Array.isArray(
              analysis.evidence,
            )
              ? analysis.evidence
              : [],
          source:
            "reddit_relationship_conversation",
          analyzedAt:
            FieldValue.serverTimestamp(),
        },
        updatedAt:
          FieldValue.serverTimestamp(),
      };

      const chatPatch = {
        ...(contactDetails.email
          ? {
              capturedEmail:
                contactDetails.email,
              primaryEmail:
                contactDetails.email,
            }
          : {}),
        ...(contactDetails.fullName
          ? {
              fullName:
                contactDetails.fullName,
            }
          : {}),
        ...(contactDetails.company
          ? {
              company:
                contactDetails.company,
            }
          : {}),
        ...(contactDetails.role
          ? {
              role:
                contactDetails.role,
            }
          : {}),
        whoTheyAre:
          analysis.whoTheyAre,
        tags,
        industryTags: tags,
        relationshipSummary:
          analysis.relationshipSummary,
        profileAnalysis: {
          whoTheyAre:
            analysis.whoTheyAre,
          tags,
          summary:
            analysis.relationshipSummary,
          confidence:
            Number(
              analysis.confidence,
            ) / 100,
          source:
            "reddit_relationship_conversation",
          analyzedAt:
            FieldValue.serverTimestamp(),
        },
        relationshipAnalysisUpdatedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      };

      const profilePatch = {
        ...(contactDetails.fullName
          ? {
              fullName:
                contactDetails.fullName,
            }
          : {}),
        ...(contactDetails.company
          ? {
              company:
                contactDetails.company,
            }
          : {}),
        ...(contactDetails.role
          ? {
              role:
                contactDetails.role,
            }
          : {}),
        ...(contactDetails.website
          ? {
              website:
                contactDetails.website,
            }
          : {}),
        ...(contactDetails.location
          ? {
              location:
                contactDetails.location,
            }
          : {}),
        platform: "reddit",
        provider: "zernio",
        username:
          redditUsername,
        whoTheyAre:
          analysis.whoTheyAre,
        tags,
        industryTags: tags,
        profileSummary:
          analysis.relationshipSummary,
        profileConfidence:
          Number(
            analysis.confidence,
          ) / 100,
        conversationTagSource:
          "reddit_relationship_conversation",
        aiRelationshipAnalysis:
          analysisPayload,
        analysisStatus:
          "analyzed",
        updatedAt:
          FieldValue.serverTimestamp(),
      };

      await Promise.all([
        relationshipRef.set(
          relationshipPatch,
          {
            merge: true,
          },
        ),
        chatRef.set(
          chatPatch,
          {
            merge: true,
          },
        ),
        redditProfileRef.set(
          profilePatch,
          {
            merge: true,
          },
        ),
      ]);

      logger.info(
        "Reddit relationship analysis completed",
        {
          uid,
          relationshipId,
          redditUsername,
          redditChatId,
          messageCount: messages.length,
          confidence:
            analysis.confidence,
          relationshipStage:
            analysis.relationshipStage,
          aiContactDetails: {
            hasFullName:
              Boolean(contactDetails.fullName),
            hasEmail:
              Boolean(contactDetails.email),
            hasPhone:
              Boolean(contactDetails.phone),
            hasCompany:
              Boolean(contactDetails.company),
            hasWebsite:
              Boolean(contactDetails.website),
            hasRole:
              Boolean(contactDetails.role),
            hasLocation:
              Boolean(contactDetails.location),
          },
          tags,
          tagCount:
            tags.length,
        },
      );

      return {
        success: true,
        cached: false,
        relationshipId,
        redditUsername,
        redditChatId,
        messageCount: messages.length,
        contactDetails,
        email:
          contactDetails.email ||
          relationship.email ||
          relationship.primaryEmail ||
          null,
        tagCount:
          tags.length,
        tags,
        analysis,
      };
    } catch (error) {
      logger.error(
        "Reddit relationship analysis failed",
        {
          uid,
          relationshipId,
          redditUsername,
          redditChatId,
          messageCount: messages.length,
          error: getErrorMessage(error),
        },
      );

      await relationshipRef.set(
        {
          aiRelationshipAnalysisError: {
            message:
              getErrorMessage(error),
            failedAt:
              FieldValue.serverTimestamp(),
          },
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      if (error instanceof HttpsError) {
        throw error;
      }

      throw new HttpsError(
        "internal",
        "Could not analyze this Reddit relationship.",
        {
          originalError:
            getErrorMessage(error),
        },
      );
    }
  },
);

module.exports = {
  analyzeRedditRelationship,
};
