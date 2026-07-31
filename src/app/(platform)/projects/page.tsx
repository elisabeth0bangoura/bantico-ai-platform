"use client";

import {
  CreditCard,
  Info,
  PanelLeft,
  Plus,
  Search,
  Trash2,
} from "lucide-react";

export default function ProjectsPage() {
  return (
    <div className="projects-page">
      <header className="projects-topbar">
        <div className="topbar-title">
          <PanelLeft size={16} strokeWidth={1.7} />
          <span>Projects</span>
        </div>

        <div className="topbar-actions">
          <button type="button" className="primary-button">
            <Plus size={16} strokeWidth={2} />
            Add new project
          </button>

          <span className="trial-text">You&apos;re on trial</span>
        </div>
      </header>

      <main className="projects-content">
        <section className="content-section">
          <div className="section-heading">
            <h1>Current plan</h1>
            <p>Plan limits and billing details</p>
          </div>

          <div className="plan-card">
            <div>
              <p className="plan-name">Starter</p>
              <p className="plan-price">$75.00/ billed per month</p>
            </div>

            <button type="button" className="secondary-button">
              <CreditCard size={16} strokeWidth={1.7} />
              Upgrade Plan
            </button>
          </div>
        </section>

        <section className="content-section">
          <div className="section-heading">
            <h2>Usage</h2>
            <p>Track how many prompts you&apos;ve assigned</p>
          </div>

          <div className="usage-grid">
            <div className="usage-card assigned-prompts-card">
              <div>
                <div className="usage-label">
                  <span>Assigned Prompts</span>
                  <Info size={15} strokeWidth={1.8} />
                </div>

                <div className="usage-number">
                  <strong>50</strong>
                  <span>/ 50</span>
                </div>
              </div>

              <div
                className="progress-container"
                tabIndex={0}
                aria-label="48 active prompts out of a limit of 50"
              >
                <div className="usage-tooltip" role="tooltip">
                  <div className="tooltip-project">
                    <ProjectLogo size={18} />
                    <strong>ASMobbin</strong>
                  </div>

                  <div className="tooltip-row">
                    <span>Active prompts</span>
                    <strong>48</strong>
                  </div>

                  <div className="tooltip-row">
                    <span>Limit</span>
                    <strong>50</strong>
                  </div>
                </div>

                <div className="progress-track">
                  <div className="progress-value" />
                </div>
              </div>
            </div>

            <div className="usage-card active-prompts-card">
              <div className="usage-label">
                <span>Active Prompts</span>
                <Info size={15} strokeWidth={1.8} />
              </div>

              <strong className="active-prompts-value">48</strong>
            </div>
          </div>
        </section>

        <section className="content-section">
          <div className="section-heading">
            <h2>Projects</h2>
            <p>Where your prompts are being used</p>
          </div>

          <div className="projects-table-card">
            <div className="table-toolbar">
              <div className="toolbar-spacer" />

              <label className="search-field">
                <Search size={16} strokeWidth={1.7} />

                <input
                  type="search"
                  placeholder="Search"
                  aria-label="Search projects"
                />
              </label>

            </div>

            <div className="table-scroll">
              <table className="projects-table">
                <thead>
                  <tr>
                    <th className="project-column">
                      <SortableHeading label="Project" />
                    </th>

                    <th>
                      <SortableHeading label="Domain" />
                    </th>

                    <th className="right-column">
                      <SortableHeading label="Active / Max Prompts" />
                    </th>

                    <th>
                      <SortableHeading label="Models" />
                    </th>

                    <th>
                      <SortableHeading label="Frequency" />
                    </th>

                    <th>
                      <SortableHeading label="Created At" />
                    </th>

                    <th>Status</th>

                    <th className="actions-column">Actions</th>
                  </tr>
                </thead>

                <tbody>
                  <tr>
                    <td>
                      <div className="project-cell">
                        <span className="project-status-dot" />

                        <ProjectLogo size={17} />

                        <span className="project-name">ASMobbin</span>
                      </div>
                    </td>

                    <td>content-mobbin.com</td>

                    <td className="right-column">
                      <span className="prompt-count">
                        48 / <span>50</span>
                      </span>
                    </td>

                    <td>
                      <div className="models-list">
                        <span className="model-icon openai-model">◎</span>
                        <span className="model-icon blue-model">✳</span>
                        <span className="google-model">G</span>
                      </div>
                    </td>

                    <td>
                      <span className="daily-badge">Daily</span>
                    </td>

                    <td>17 hr. ago</td>

                    <td>
                      <span className="trial-badge">Trial</span>
                    </td>

                    <td className="actions-column">
                      <button
                        type="button"
                        className="delete-button"
                        aria-label="Delete ASMobbin project"
                      >
                        <Trash2 size={16} strokeWidth={1.8} />
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>

      <button
        type="button"
        className="chat-button"
        aria-label="Open support chat"
      >
        <span className="chat-bubble">
          <span />
        </span>
      </button>

      <style jsx>{`
        :global(*) {
          box-sizing: border-box;
        }

        :global(body) {
          margin: 0;
        }

        button,
        input {
          font: inherit;
        }

        button {
          color: inherit;
        }

        .projects-page {
          position: relative;
          width: 100%;
          min-width: 0;
          min-height: 100vh;
          overflow-x: hidden;
          background: #ffffff;
          color: #181818;
          font-family:
            Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI",
            sans-serif;
        }

        .projects-topbar {
          width: 100%;
          height: 48px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 20px;
          padding: 0 16px 0 18px;
          border-bottom: 1px solid #e7e7e7;
          background: #ffffff;
        }

        .topbar-title {
          display: flex;
          align-items: center;
          gap: 10px;
          color: #3f3f3f;
          font-size: 13px;
          font-weight: 500;
        }

        .topbar-actions {
          display: flex;
          align-items: center;
          gap: 13px;
        }

        .primary-button,
        .secondary-button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          white-space: nowrap;
          cursor: pointer;
        }

        .primary-button {
          height: 31px;
          padding: 0 14px;
          border: 1px solid #8677ff;
          border-radius: 8px;
          background: #8677ff;
          color: #ffffff;
          font-size: 12px;
          font-weight: 500;
          box-shadow: 0 2px 6px rgba(134, 119, 255, 0.24);
          transition:
            background 150ms ease,
            border-color 150ms ease,
            box-shadow 150ms ease,
            transform 150ms ease;
        }

        .primary-button:hover {
          border-color: #7565f3;
          background: #7565f3;
          box-shadow: 0 3px 8px rgba(134, 119, 255, 0.3);
        }

        .primary-button:active,
        .secondary-button:active {
          transform: translateY(1px);
        }

        .table-add-button {
          height: 29px;
        }

        .secondary-button {
          min-height: 29px;
          padding: 0 13px;
          border: 1px solid #dddddd;
          border-radius: 8px;
          background: #ffffff;
          color: #202020;
          font-size: 12px;
          font-weight: 500;
          box-shadow:
            0 1px 1px rgba(0, 0, 0, 0.03),
            0 2px 6px rgba(0, 0, 0, 0.025);
          transition:
            border-color 150ms ease,
            background 150ms ease,
            transform 150ms ease;
        }

        .secondary-button:hover {
          border-color: #cfcfcf;
          background: #fafafa;
        }

        .trial-text {
          color: #4b4b4b;
          font-size: 12px;
          white-space: nowrap;
        }

        .projects-content {
          width: 100%;
          min-width: 0;
          padding: 19px 24px 96px;
        }

        .content-section + .content-section {
          margin-top: 31px;
        }

        .section-heading {
          margin-bottom: 23px;
        }

        .section-heading h1,
        .section-heading h2 {
          margin: 0 0 5px;
          color: #171717;
          font-size: 16px;
          font-weight: 650;
          line-height: 21px;
          letter-spacing: -0.015em;
        }

        .section-heading p {
          margin: 0;
          color: #606060;
          font-size: 13px;
          line-height: 18px;
        }

        .plan-card {
          width: 100%;
          min-height: 55px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 20px;
          padding: 10px 14px 10px 16px;
          border-radius: 9px;
          background: #fafafa;
        }

        .plan-name,
        .plan-price {
          margin: 0;
        }

        .plan-name {
          color: #1f1f1f;
          font-size: 13px;
          font-weight: 650;
          line-height: 18px;
        }

        .plan-price {
          color: #555555;
          font-size: 12px;
          line-height: 17px;
        }

        .usage-grid {
          display: grid;
          grid-template-columns: minmax(0, 2.05fr) minmax(250px, 1fr);
          gap: 15px;
        }

        .usage-card {
          min-height: 145px;
          border: 1px solid #dedede;
          border-radius: 11px;
          background: #ffffff;
          box-shadow: 0 1px 1px rgba(0, 0, 0, 0.02);
        }

        .assigned-prompts-card {
          position: relative;
          padding: 13px 16px 17px;
        }

        .active-prompts-card {
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          padding: 14px 16px 18px;
        }

        .usage-label {
          display: flex;
          align-items: center;
          gap: 7px;
          color: #555555;
          font-size: 13px;
          line-height: 18px;
        }

        .usage-number {
          display: flex;
          align-items: baseline;
          gap: 6px;
          margin-top: 2px;
        }

        .usage-number strong {
          color: #181818;
          font-size: 24px;
          font-weight: 680;
          line-height: 30px;
        }

        .usage-number span {
          color: #555555;
          font-size: 14px;
        }

        .active-prompts-value {
          color: #181818;
          font-size: 18px;
          font-weight: 650;
          line-height: 24px;
        }

        .progress-container {
          position: absolute;
          right: 16px;
          bottom: 17px;
          left: 16px;
          padding-top: 48px;
          outline: none;
          cursor: pointer;
        }

        .progress-track {
          width: 100%;
          height: 28px;
          overflow: hidden;
          border-radius: 6px;
          background: #f1f1f1;
        }

        .progress-value {
          width: 96%;
          height: 100%;
          border-radius: inherit;
          background: #8677ff;
        }

        .usage-tooltip {
          position: absolute;
          z-index: 5;
          top: -36px;
          left: 54%;
          width: 142px;
          overflow: hidden;
          padding: 8px 10px 8px 14px;
          border: 1px solid #e3e3e3;
          border-radius: 9px;
          background: #ffffff;
          box-shadow:
            0 5px 14px rgba(0, 0, 0, 0.08),
            0 1px 3px rgba(0, 0, 0, 0.05);
          opacity: 0;
          visibility: hidden;
          pointer-events: none;
          transform: translate(-50%, 7px);
          transition:
            opacity 150ms ease,
            visibility 150ms ease,
            transform 150ms ease;
        }

        .progress-container:hover .usage-tooltip,
        .progress-container:focus-visible .usage-tooltip {
          opacity: 1;
          visibility: visible;
          transform: translate(-50%, 0);
        }

        .usage-tooltip::before {
          position: absolute;
          top: 8px;
          bottom: 8px;
          left: 0;
          width: 4px;
          border-radius: 0 4px 4px 0;
          background: #8677ff;
          content: "";
        }

        .tooltip-project {
          display: flex;
          align-items: center;
          gap: 6px;
          margin-bottom: 4px;
          color: #252525;
          font-size: 11px;
        }

        .tooltip-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          color: #4c4c4c;
          font-size: 11px;
          line-height: 17px;
        }

        .tooltip-row strong {
          color: #252525;
        }

        .projects-table-card {
          width: 100%;
          overflow: hidden;
          border: 1px solid #dedede;
          border-radius: 11px;
          background: #ffffff;
        }

        .table-toolbar {
          min-height: 46px;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 8px 14px;
          border-bottom: 1px solid #e8e8e8;
        }

        .toolbar-spacer {
          flex: 1;
        }

        .search-field {
          width: 176px;
          height: 29px;
          display: flex;
          align-items: center;
          gap: 7px;
          padding: 0 10px;
          border: 1px solid #dedede;
          border-radius: 8px;
          background: #ffffff;
          color: #999999;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.02);
        }

        .search-field:focus-within {
          border-color: #8677ff;
          box-shadow: 0 0 0 3px rgba(134, 119, 255, 0.1);
        }

        .search-field input {
          width: 100%;
          min-width: 0;
          padding: 0;
          border: 0;
          outline: 0;
          background: transparent;
          color: #292929;
          font-size: 12px;
        }

        .search-field input::placeholder {
          color: #9c9c9c;
        }

        .table-scroll {
          width: 100%;
          overflow-x: auto;
        }

        .projects-table {
          width: 100%;
          min-width: 1000px;
          border-spacing: 0;
          border-collapse: separate;
          table-layout: auto;
          color: #292929;
          font-size: 12px;
        }

        .projects-table th,
        .projects-table td {
          height: 42px;
          padding: 0 12px;
          border-right: 1px solid #e7e7e7;
          border-bottom: 1px solid #e7e7e7;
          white-space: nowrap;
        }

        .projects-table th:last-child,
        .projects-table td:last-child {
          border-right: 0;
        }

        .projects-table tbody tr:last-child td {
          border-bottom: 0;
        }

        .projects-table th {
          height: 40px;
          background: #fafafa;
          color: #969696;
          font-size: 11px;
          font-weight: 450;
          text-align: left;
        }

        .project-column {
          width: 35%;
        }

        .right-column {
          text-align: right !important;
        }

        .actions-column {
          width: 65px;
          text-align: center !important;
        }

        .sortable-heading {
          width: 100%;
          display: inline-flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }

        .sort-arrows {
          display: inline-flex;
          flex-direction: column;
          color: #a5a5a5;
          line-height: 5px;
        }

        .sort-arrows span {
          display: block;
          height: 5px;
          font-size: 8px;
          line-height: 5px;
        }

        .project-cell {
          display: flex;
          align-items: center;
          gap: 7px;
        }

        .project-status-dot {
          width: 7px;
          height: 7px;
          flex-shrink: 0;
          border-radius: 999px;
          background: #8677ff;
        }

        .project-name {
          color: #242424;
          font-weight: 520;
        }

        .prompt-count > span {
          padding: 2px 5px;
          border: 1px solid #dcdcdc;
          border-radius: 6px;
          background: #ffffff;
        }

        .models-list {
          display: flex;
          align-items: center;
          gap: 5px;
        }

        .model-icon {
          width: 17px;
          height: 17px;
          display: inline-grid;
          place-items: center;
          overflow: hidden;
          border-radius: 5px;
          font-size: 11px;
          font-weight: 700;
        }

        .openai-model {
          background: #101010;
          color: #ffffff;
        }

        .blue-model {
          background: #5ec3cf;
          color: #ffffff;
        }

        .google-model {
          font-size: 14px;
          font-weight: 700;
          background: linear-gradient(
            140deg,
            #4285f4 15%,
            #34a853 40%,
            #fbbc05 65%,
            #ea4335 85%
          );
          background-clip: text;
          color: transparent;
          -webkit-background-clip: text;
        }

        .daily-badge,
        .trial-badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 21px;
          padding: 1px 6px;
          border-radius: 6px;
          font-size: 11px;
          line-height: 16px;
        }

        .daily-badge {
          border: 1px solid #b8edcb;
          background: #dff8e7;
          color: #17964b;
        }

        .trial-badge {
          border: 1px solid #f5e296;
          background: #fff5c9;
          color: #b68c00;
        }

        .delete-button {
          width: 30px;
          height: 30px;
          display: inline-grid;
          place-items: center;
          padding: 0;
          border: 0;
          border-radius: 7px;
          background: transparent;
          cursor: pointer;
          transition:
            background 150ms ease,
            color 150ms ease;
        }

        .delete-button:hover {
          background: #f1efff;
          color: #7565f3;
        }

        .chat-button {
          position: fixed;
          right: 20px;
          bottom: 20px;
          z-index: 20;
          width: 47px;
          height: 47px;
          display: grid;
          place-items: center;
          padding: 0;
          border: 0;
          border-radius: 999px;
          background: #050505;
          box-shadow:
            0 5px 15px rgba(0, 0, 0, 0.2),
            0 1px 3px rgba(0, 0, 0, 0.12);
          cursor: pointer;
        }

        .chat-bubble {
          position: relative;
          width: 24px;
          height: 20px;
          border-radius: 7px;
          background: #ffffff;
        }

        .chat-bubble::after {
          position: absolute;
          right: 3px;
          bottom: -3px;
          width: 7px;
          height: 7px;
          background: #ffffff;
          content: "";
          clip-path: polygon(0 0, 100% 0, 100% 100%);
        }

        .chat-bubble span {
          position: absolute;
          right: 5px;
          bottom: 5px;
          left: 5px;
          height: 4px;
          border-bottom: 1.5px solid #050505;
          border-radius: 0 0 10px 10px;
        }

        @media (max-width: 1050px) {
          .usage-grid {
            grid-template-columns: minmax(0, 1.7fr) minmax(220px, 0.8fr);
          }

          .usage-tooltip {
            left: 58%;
          }
        }

        @media (max-width: 820px) {
          .projects-content {
            padding: 20px 15px 76px;
          }

          .usage-grid {
            grid-template-columns: 1fr;
          }

          .active-prompts-card {
            min-height: 110px;
          }

          .usage-tooltip {
            left: 58%;
          }
        }

        @media (max-width: 600px) {
          .projects-topbar {
            padding: 0 12px;
          }

          .topbar-title span,
          .trial-text {
            display: none;
          }

          .primary-button {
            padding: 0 11px;
          }

          .plan-card {
            align-items: flex-start;
            flex-direction: column;
          }

          .assigned-prompts-card {
            min-height: 165px;
          }

          .usage-tooltip {
            left: 68%;
          }

          .table-toolbar {
            flex-wrap: wrap;
          }

          .toolbar-spacer {
            display: none;
          }

          .search-field {
            flex: 1;
            min-width: 150px;
          }

          .table-add-button {
            flex-shrink: 0;
          }

          .chat-button {
            right: 14px;
            bottom: 14px;
          }
        }
      `}</style>
    </div>
  );
}

type ProjectLogoProps = {
  size: number;
};

function ProjectLogo({ size }: ProjectLogoProps) {
  return (
    <span
      className="project-logo"
      style={{
        width: size,
        height: size,
      }}
    >
      <span />

      <style jsx>{`
        .project-logo {
          display: inline-grid;
          place-items: center;
          flex-shrink: 0;
          overflow: hidden;
          border-radius: 999px;
          background: #050505;
        }

        .project-logo > span {
          width: 0;
          height: 0;
          border-right: 4px solid transparent;
          border-bottom: 7px solid #ffffff;
          border-left: 4px solid transparent;
          transform: translateY(-1px);
        }
      `}</style>
    </span>
  );
}

type SortableHeadingProps = {
  label: string;
};

function SortableHeading({ label }: SortableHeadingProps) {
  return (
    <span className="sortable-heading">
      <span>{label}</span>

      <span className="sort-arrows" aria-hidden="true">
        <span>⌃</span>
        <span>⌄</span>
      </span>
    </span>
  );
}