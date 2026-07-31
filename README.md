# Bantico AI-Powered Conversation-First CRM

Bantico is an AI-powered, conversation-first CRM currently in development.

It helps freelancers, founders, agencies, sales professionals, and community builders discover valuable conversations, manage customers and communities, and keep every relationship organized across social platforms and email.

Instead of starting with an empty CRM that users must manually fill, Bantico starts with the conversations they are already having.

It connects messages, posts, comments, and future email conversations to the people behind them, automatically creates relationship profiles, preserves important context, and helps users understand which opportunities need attention next.

> Turn conversations into organized relationships, preserve the context automatically, and clearly show which opportunities need attention next.

This repository is a public project showcase. The complete production source code remains private.

---

## Current Stage

Bantico is currently in active development and customer validation.

The current version focuses on connecting Reddit activity with an organized relationship-management workspace.

This includes:

- Reddit chats
- Reddit posts
- Reddit comments and replies
- Relationship profiles
- AI-generated summaries
- Automatic information extraction
- Interaction history
- Opportunity and interest signals
- Follow-up organization

Additional communication channels, including email and other social platforms, may be added as the product develops.

---

## The Problem

Important business relationships often begin inside normal conversations.

A potential customer may:

- Reply to a Reddit post
- Send a private message
- Comment on a discussion
- Share their company website
- Mention a business problem
- Provide their email address
- Ask about a service
- Return weeks later through another conversation

However, the context surrounding that person is usually fragmented.

People repeatedly said they:

- Lose track of conversations and the people behind them
- Forget who needs a reply or follow-up
- Cannot remember the full context of older relationships
- Have conversations spread across different platforms
- Manually copy information from messages into a CRM
- Struggle to identify which people are genuinely interested
- Waste time researching people and companies before deciding whether they matter
- Have too many contacts and cannot tell which ones deserve attention
- Use separate tools for conversations, prospecting, notes, tasks, and CRM records

Traditional CRMs organize database records.

Bantico organizes the relationships already developing through conversations.

---

## Product Workflow

```text
Connected social and email conversations
                ↓
Person and relationship identification
                ↓
Automatic information extraction
                ↓
AI-generated relationship profile
                ↓
Unified interaction history
                ↓
Interest and opportunity detection
                ↓
Priority and next-action recommendations
                ↓
Follow-up with the right person

Bantico connects individual interactions to the relationship behind them.

A chat, post, comment, reply, note, or email should not exist as an isolated item. Each interaction contributes to a continuously updated understanding of the person and the opportunity.

Core Product Areas
Conversations

Users can view the conversations taking place across connected platforms.

The current product includes support for:

Reddit chats
Reddit posts
Reddit comments
Comment replies
Conversation history
Associated relationship information

The goal is to let users understand both the conversation and the person behind it without constantly switching between platforms.

Relationships

Every relevant person can become an organized relationship inside Bantico.

The Relationships workspace provides a structured view of:

Who the person is
Where the relationship originated
What conversations have taken place
What information the person has shared
Whether there may be a customer or business opportunity
When the relationship was last active
Whether a response or follow-up is needed
What the user should do next
Relationship Profiles

Each relationship receives a dedicated profile page.

A profile may contain:

Name
Username
Profile image
Email address
Phone number
Company
Company website
Role or profession
Location
Social profiles
Relationship status
Lead or opportunity stage
Interest level
AI-generated summary
Important facts
Needs and problems mentioned
Complete interaction timeline
Reddit chats
Reddit posts and comments
Notes
Follow-up tasks
Suggested next action
Sources for extracted information

The profile develops as more conversations take place.

Automatic Information Capture

Bantico extracts useful information directly from conversations.

For example, when someone shares:

Their real name
Email address
Company
Website
Profession
Location
Business problem
Service need
Budget information
Preferred contact method

Bantico can identify that information and add it to the appropriate relationship profile.

Users should not have to repeatedly copy information from messages into CRM fields.

Extracted information should remain connected to its original source so users can understand where it came from.

Unified Interaction History

A relationship should retain its history even when the conversation moves between channels.

The interaction timeline is designed to combine:

Private messages
Posts
Comments
Replies
Email threads
Notes
Status changes
Extracted information
Follow-up activity

This gives users the complete context of a relationship rather than a disconnected list of messages.

Opportunity Detection

Bantico helps users recognize when a normal conversation may represent a meaningful opportunity.

Signals may include:

The person describes a business problem
The person asks for help
The person expresses interest in a service
The person shares contact information
The person requests pricing
The person asks to continue the conversation privately
The person mentions a company or active project
The person repeatedly engages with relevant content

Bantico does not treat every interaction as a sales lead.

The goal is to help users identify which relationships appear relevant and explain why.

Prioritization and Follow-Up

Bantico is designed to show users where their attention is needed.

This may include:

Conversations waiting for a reply
Relationships requiring follow-up
People showing strong interest
Newly identified opportunities
Relationships that have become inactive
Important context from previous conversations
Suggested next actions

The user should not need to manually search through every conversation to decide what to do next.

AI and Context Workflows

Bantico uses structured AI workflows to support tasks such as:

Connecting interactions to the correct relationship
Extracting information from conversations
Identifying names, companies, websites, and contact details
Summarizing long conversation histories
Detecting needs, pain points, and goals
Identifying potential interest or opportunity signals
Separating confirmed information from inference
Suggesting relationship categories
Recommending follow-up actions
Prioritizing relationships that may require attention
Updating relationship profiles as new context becomes available

AI-generated information should clearly distinguish between:

Confirmed facts
Information directly stated by the person
AI-generated summaries
Inferences
Uncertain information
Original sources
Product Principles

Bantico is being developed around several principles.

Conversations come first

The conversation is the original source of relationship context.

Users should not need to recreate that context manually inside a CRM.

Relationships are more important than isolated messages

Chats, comments, posts, replies, and emails should contribute to one continuous relationship history.

Context should be preserved automatically

Important details should not disappear inside old messages or depend on the user remembering them.

Information should remain traceable

Users should be able to see where extracted information originated.

Opportunities should be explained

Bantico should explain why a relationship may be relevant instead of assigning unexplained AI scores.

The next action should be clear

Users should quickly understand who needs a reply, who needs a follow-up, and which opportunities deserve attention.

The CRM should reduce organization work

Bantico should organize relationships around real activity instead of requiring users to maintain complex databases manually.

What Bantico Is Not

Bantico is not primarily:

A large database of scraped companies
A traditional spreadsheet-style CRM
A generic cold-email automation tool
A freelance marketplace
A system that forces users to manually create every contact
A black-box lead-scoring platform

Bantico begins with real conversations and helps users turn those conversations into organized, actionable relationships.

Intended Users

Bantico is being designed for people who build opportunities through direct conversations, including:

Freelancers
Service providers
Startup founders
Website designers and developers
Web development agencies
SEO specialists
Digital marketing agencies
Sales professionals
Consultants
Community managers
Creators managing customer or community relationships
My Role

I am independently responsible for the product and technical development of Bantico.

My work includes:

Product strategy
Customer interviews and validation
Product architecture
Workflow design
UI/UX design
Frontend development
Backend development
Database architecture
Authentication
Social-platform integrations
AI and large language model integrations
Structured information-extraction workflows
Relationship-profile generation
Conversation processing
Opportunity-detection workflows
Testing
Deployment
Technology Stack

The current technology stack includes:

TypeScript
JavaScript
React
Next.js
Node.js
Firebase
Cloud Firestore
Firebase Authentication
REST APIs
Reddit integrations
Large language model integrations
Structured AI outputs
Git
GitHub

The architecture continues to evolve as the product is developed and validated.

Repository Status

This public repository contains project documentation and selected information about Bantico’s product and technical development.

The following are not included publicly:

Production source code
Proprietary prompts
Internal AI workflows
API credentials
Authentication credentials
Customer information
Private conversation data
Private company data
Commercial business logic

Selected interface screenshots, recreated components, architecture explanations, and technical examples may be added as development continues.

Developer

Elisabeth Bangoura

Full-stack and mobile developer based in Frankfurt, Germany.

GitHub: github.com/elisabeth0bangoura
Email: elisabeth97bangoura@gmail.com
