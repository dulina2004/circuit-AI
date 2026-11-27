import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import {
  BookOpen,
  Boxes,
  CircuitBoard,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  FlaskConical,
  History,
  LoaderCircle,
  Plus,
  Settings2,
  Sparkles,
  Terminal,
} from "lucide-react";
import "./style.css";

type Issue = { stage: string; message: string };
type Preferences = {
  model: string;
  simulate: boolean;
  autoRepair: boolean;
  maxAttempts: number;
};
type Status = {
  geminiConfigured: boolean;
  hasGeminiKey: boolean;
  model: string;
  tinkercad: { session: string; browser: boolean; loginError?: string };
  simulationEnabled: boolean;
  version: string;
};
type Spec = {
  title?: string;
  code?: string;
  parts: {
    ref: string;
    type: string;
    at?: string;
    props?: Record<string, unknown>;
  }[];
};
type Job = {
  id: string;
  status: string;
  prompt: string;
  createdAt: string;
  attempt: number;
  provider?: string;
  model?: string;
  buildAttempt: number;
  error?: string;
  explanation?: string;
  project?: {
    url: string;
    title: string;
    verifiedAt?: string;
    screenshot?: boolean;
  };
  specification?: Spec;
  validation?: { errors: Issue[]; warnings: Issue[] };
  simulation?: {
    status: string;
    failures?: string[];
    warnings?: string[];
    serial?: string;
    samples?: unknown[];
  };
};
type Part = {
  id: string;
  label: string;
  notes?: string;
  pins: Record<string, unknown>;
  props?: { name: string; doc: string }[];
};
type JobEvent = { seq: number; status: string; message: string; at: string };
type Example = { id: string; specification: Spec };
const terminal = (state: string) =>
  ["completed", "failed", "cancelled"].includes(state);
const label = (value: string) => value.replaceAll("_", " ");
const date = (value: string) => new Date(value).toLocaleString();
const suggestions = [
  "Blink a single LED",
  "Build a three-LED traffic light",
  "Turn on an LED with a pushbutton",
  "Make an LDR street light",
  "Control a servo with a potentiometer",
  "Create an ultrasonic distance monitor",
];

async function api<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(
    "/api" + url,
    method === "GET"
      ? {}
      : {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body ?? {}),
        },
  );
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      data.error || "The local server could not complete the request.",
    );
  return data as T;
}

function useApi<T>(path: string, interval?: number) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = () =>
      void api<T>(path).then(
        (data) => {
          if (active) {
            setValue(data);
            setError("");
          }
        },
        (error) => {
          if (active) setError(error.message);
        },
      );
    load();
    const timer = interval ? window.setInterval(load, interval) : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [path, interval]);
  return { value, error };
}

function ErrorMessage({ message }: { message?: string }) {
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null;
}

function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={
        "pill " +
        (["completed", "passed", "signed_in"].includes(status)
          ? "success"
          : status === "failed"
            ? "danger"
            : "")
      }
    >
      {label(status)}
    </span>
  );
}

function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </header>
  );
}

function JobList({ jobs }: { jobs: Job[] }) {
  if (!jobs.length)
    return (
      <div className="empty">
        <History size={24} />
        <p>No matching generations yet.</p>
      </div>
    );
  return (
    <div className="job-list">
      {jobs.map((job) => (
        <Link className="job-row" key={job.id} to={"/jobs/" + job.id}>
          {job.project?.screenshot ? (
            <img src={`/api/jobs/${job.id}/screenshot`} alt="" loading="lazy" />
          ) : (
            <div className="job-icon">
              <CircuitBoard size={21} />
            </div>
          )}
          <div className="job-text">
            <strong>{job.project?.title ?? job.prompt}</strong>
            <span>
              {job.project ? job.prompt + " · " : ""}
              {date(job.createdAt)}
            </span>
          </div>
          <StatusPill status={job.status} />
        </Link>
      ))}
    </div>
  );
}

function Home({ status }: { status?: Status }) {
  const location = useLocation();
  const [prompt, setPrompt] = useState(String(location.state?.prompt ?? ""));
  const [overrides, setOverrides] = useState<Partial<Preferences>>({});
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const { value: preferences } = useApi<Preferences>("/settings");
  const jobs = useApi<Job[]>("/jobs");
  const navigate = useNavigate();
  const simulate =
    status?.simulationEnabled !== false &&
    (overrides.simulate ?? preferences?.simulate ?? true);
  const autoRepair = overrides.autoRepair ?? preferences?.autoRepair ?? true;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const job = await api<{ jobId: string }>("/generate", "POST", {
        prompt,
        options: { simulate, autoRepair },
      });
      navigate("/jobs/" + job.jobId);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div className="hero">
        <span className="hero-mark">
          <CircuitBoard size={29} />
        </span>
        <PageHeader
          title="Turn your ideas into real circuits."
          subtitle="Describe an Arduino circuit and build an editable design in Tinkercad."
        />
      </div>
      <form className="panel composer" onSubmit={submit}>
        <label htmlFor="prompt">Circuit description</label>
        <textarea
          id="prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={4000}
          minLength={3}
          required
          placeholder="Build a three-LED traffic light with a pedestrian crossing button…"
        />
        <div className="composer-bottom">
          <div className="toggles">
            <label>
              <input
                type="checkbox"
                checked={simulate}
                disabled={status?.simulationEnabled === false}
                onChange={(e) =>
                  setOverrides({ ...overrides, simulate: e.target.checked })
                }
              />{" "}
              Run simulation
            </label>
            <label>
              <input
                type="checkbox"
                checked={autoRepair}
                onChange={(e) =>
                  setOverrides({ ...overrides, autoRepair: e.target.checked })
                }
              />{" "}
              Auto-repair
            </label>
          </div>
          <button
            className="primary"
            disabled={pending || prompt.trim().length < 3}
          >
            {pending ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <Sparkles size={17} />
            )}{" "}
            Generate circuit
          </button>
        </div>
        <ErrorMessage message={error} />
      </form>
      {status && !status.geminiConfigured && (
        <p className="notice">
          Configure Gemini to start generating circuits.{" "}
          <Link to="/settings">Open settings</Link>
        </p>
      )}
      <section className="section">
        <h2>Try an example</h2>
        <div className="suggestions">
          {suggestions.map((example) => (
            <button
              key={example}
              onClick={() => {
                setPrompt(example);
                document.getElementById("prompt")?.focus();
              }}
            >
              <CircuitBoard size={16} /> {example}
            </button>
          ))}
        </div>
      </section>
      <section className="section">
        <div className="section-title">
          <h2>Recent projects</h2>
          <Link to="/history">View history</Link>
        </div>
        <ErrorMessage message={jobs.error} />
        <JobList jobs={(jobs.value ?? []).slice(0, 4)} />
      </section>
    </>
  );
}

function HistoryPage() {
  const { value, error } = useApi<Job[]>("/jobs", 4000);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const jobs = (value ?? []).filter(
    (j) =>
      (filter === "all" ||
        (filter === "active" ? !terminal(j.status) : j.status === filter)) &&
      (j.prompt + " " + (j.project?.title ?? ""))
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <>
      <PageHeader
        title="Project history"
        subtitle="Find saved circuits and track previous generations."
      />
      <div className="toolbar">
        <input
          aria-label="Search history"
          placeholder="Search projects or prompts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="Filter by status"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {["all", "active", "completed", "failed", "cancelled"].map(
            (state) => (
              <option key={state} value={state}>
                {state === "all" ? "All statuses" : label(state)}
              </option>
            ),
          )}
        </select>
      </div>
      <ErrorMessage message={error} />
      <JobList jobs={jobs} />
    </>
  );
}

function Sketch({ code }: { code: string }) {
  const tokens = code.split(
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|\b(?:void|int|float|bool|long|const|if|else|while|for|return|HIGH|LOW|OUTPUT|INPUT|INPUT_PULLUP)\b)/g,
  );
  return (
    <pre className="code">
      <code>
        {tokens.map((token, index) =>
          index % 2 ? (
            <span
              className={token.startsWith("/") ? "comment" : "keyword"}
              key={index}
            >
              {token}
            </span>
          ) : (
            token
          ),
        )}
      </code>
    </pre>
  );
}

function JobPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [job, setJob] = useState<Job>();
  const [timeline, setTimeline] = useState<JobEvent[]>([]);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [tab, setTab] = useState("Overview");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    let revision = 0;
    setJob(undefined);
    setTimeline([]);
    setError("");
    setActionError("");
    setTab("Overview");
    setCopied(false);
    setBusy(false);
    const refresh = () => {
      const current = ++revision;
      void api<Job>("/jobs/" + id).then(
        (data) => {
          if (active && current === revision) {
            setJob(data);
            setError("");
          }
        },
        (err) => {
          if (active && current === revision) setError(err.message);
        },
      );
    };
    refresh();
    const stream = new EventSource(`/api/jobs/${id}/events`);
    stream.onmessage = (message) => {
      const event: JobEvent = JSON.parse(message.data);
      setTimeline((events) =>
        events.some((e) => e.seq === event.seq) ? events : [...events, event],
      );
      refresh();
    };
    stream.addEventListener("finished", () => {
      stream.close();
      refresh();
    });
    return () => {
      active = false;
      stream.close();
    };
  }, [id]);
  async function action(name: "cancel" | "retry") {
    setBusy(true);
    setActionError("");
    try {
      const result = await api<{ jobId?: string }>(
        `/jobs/${id}/${name}`,
        "POST",
      );
      if (result.jobId) navigate("/jobs/" + result.jobId);
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!job)
    return (
      <>
        {error ? (
          <ErrorMessage message={error} />
        ) : (
          <p role="status">Loading generation…</p>
        )}
      </>
    );
  const downloads = (
    <div className="actions">
      {job.specification?.code && (
        <a className="button" href={`/api/jobs/${id}/code`} download>
          <Download size={16} /> Arduino code
        </a>
      )}
      {job.specification && (
        <a className="button" href={`/api/jobs/${id}/specification`} download>
          <Download size={16} /> JSON
        </a>
      )}
    </div>
  );
  const log = (
    <ol className="timeline">
      {timeline.map((e) => (
        <li key={e.seq}>
          <Clock3 size={16} />
          <div>
            <span>{e.message}</span>
            <small>{date(e.at)}</small>
          </div>
        </li>
      ))}
    </ol>
  );
  const active = !terminal(job.status);
  const project = job.project;
  return (
    <>
      <PageHeader
        title={project?.title ?? "Circuit generation"}
        subtitle={job.prompt}
      />
      <div className="toolbar between">
        <div className="actions">
          <StatusPill status={job.status} />
          <span className="muted">
            Generation attempt {job.attempt || "pending"} · {job.buildAttempt}{" "}
            builds
            {job.provider &&
              ` · ${job.provider}${job.model ? ` · ${job.model}` : ""}`}
          </span>
        </div>
        {active ? (
          <button disabled={busy} onClick={() => void action("cancel")}>
            Cancel generation
          </button>
        ) : (
          job.status !== "completed" && (
            <button disabled={busy} onClick={() => void action("retry")}>
              Retry as new generation
            </button>
          )
        )}
      </div>
      <ErrorMessage message={actionError || error || job.error} />
      {project && (
        <div className="panel project">
          {project.screenshot && (
            <img
              className="capture"
              src={`/api/jobs/${id}/screenshot`}
              alt="Tinkercad circuit editor capture"
            />
          )}
          <div className="project-body">
            <div className="actions">
              <a
                className="button primary"
                href={project.url}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={16} /> Open in Tinkercad
              </a>
              <button
                onClick={() =>
                  void navigator.clipboard.writeText(project.url).then(
                    () => setCopied(true),
                    () =>
                      setActionError(
                        "Clipboard unavailable. Copy the editor URL below.",
                      ),
                  )
                }
              >
                <Copy size={16} /> {copied ? "Copied" : "Copy link"}
              </button>
            </div>
            <p className="muted">
              <a href={project.url}>{project.url}</a>
            </p>
            <p className="muted">
              {project.verifiedAt
                ? "Saved and verified " + date(project.verifiedAt)
                : "Save verification pending or incomplete."}{" "}
              This is an owner editor link. To invite someone, use Tinkercad’s
              sharing controls and review the access settings.
            </p>
          </div>
        </div>
      )}
      {active && (
        <section className="section panel detail">
          <h2>
            <LoaderCircle className="spin" size={19} /> {label(job.status)}
          </h2>
          {log}
        </section>
      )}
      {(job.specification || !active) && (
        <section className="section">
          <div className="tabs" aria-label="Project details">
            {[
              "Overview",
              "Components",
              "Arduino Code",
              "JSON",
              "Simulation",
              "Logs",
            ].map((name) => (
              <button
                key={name}
                aria-pressed={tab === name}
                onClick={() => setTab(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="panel detail">
            {tab === "Overview" && (
              <>
                <h2>Validation</h2>
                {job.explanation && <p>{job.explanation}</p>}
                {job.validation && !job.validation.errors.length && (
                  <p>Schema, layout and electrical rules passed.</p>
                )}
                {[
                  ...(job.validation?.errors ?? []),
                  ...(job.validation?.warnings ?? []),
                ].map((issue, index) => (
                  <p key={index} className="notice">
                    {issue.stage} · {issue.message}
                  </p>
                ))}
                {downloads}
              </>
            )}
            {tab === "Components" && (
              <div className="component-list">
                {job.specification?.parts.map((p) => (
                  <p key={p.ref}>
                    <strong>{p.ref}</strong> · {p.type} {p.at && "· " + p.at}
                  </p>
                )) ?? "Specification unavailable."}
              </div>
            )}
            {tab === "Arduino Code" && (
              <>
                {job.specification?.code ? (
                  <Sketch code={job.specification.code} />
                ) : (
                  <p>No Arduino sketch available.</p>
                )}
                {downloads}
              </>
            )}
            {tab === "JSON" && (
              <>
                {job.specification ? (
                  <pre className="code">
                    {JSON.stringify(job.specification, null, 2)}
                  </pre>
                ) : (
                  <p>No specification available.</p>
                )}
                {downloads}
              </>
            )}
            {tab === "Simulation" && (
              <>
                {job.simulation ? (
                  <>
                    <StatusPill status={job.simulation.status} />
                    {job.simulation.status === "executed" && (
                      <p>
                        Simulator startup observed. Circuit behavior was not
                        verified.
                      </p>
                    )}
                    {job.simulation.status === "inconclusive" && (
                      <p>
                        Simulation ran, but the available observations could not
                        verify every behavior check.
                      </p>
                    )}
                    {[
                      ...(job.simulation.failures ?? []),
                      ...(job.simulation.warnings ?? []),
                    ].map((message, i) => (
                      <p key={i} className="notice">
                        {message}
                      </p>
                    ))}
                    {job.simulation.serial && (
                      <pre className="code">{job.simulation.serial}</pre>
                    )}
                    {Boolean(job.simulation.samples?.length) && (
                      <pre className="code">
                        {JSON.stringify(job.simulation.samples, null, 2)}
                      </pre>
                    )}
                  </>
                ) : (
                  <p>No simulation result available.</p>
                )}
              </>
            )}
            {tab === "Logs" && log}
          </div>
        </section>
      )}
      {!active && (
        <Link className="button new-again" to="/">
          <Plus size={16} /> Generate another circuit
        </Link>
      )}
    </>
  );
}

const category = (id: string) =>
  ["led", "rgb-led", "piezo", "servo", "dc-motor", "dc-motor-encoder"].includes(
    id,
  )
    ? "Output"
    : ["ultrasonic", "tmp36", "ir-receiver", "photoresistor", "pir"].includes(
          id,
        )
      ? "Sensor"
      : "Circuit component";
function Library() {
  const { value, error } = useApi<Part[]>("/components");
  const [query, setQuery] = useState("");
  return (
    <>
      <PageHeader
        title="Component library"
        subtitle="Parts, terminals and properties supported by the Tinkercad builder."
      />
      <div className="toolbar">
        <input
          aria-label="Search components"
          placeholder="Search components"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <ErrorMessage message={error} />
      <div className="card-grid">
        {(value ?? [])
          .filter((p) =>
            (p.id + " " + p.label).toLowerCase().includes(query.toLowerCase()),
          )
          .map((p) => (
            <article className="panel card" key={p.id}>
              <StatusPill status={category(p.id)} />
              <h2>{p.label}</h2>
              <p className="muted">
                {p.id === "battery-9v"
                  ? "Off-board placement"
                  : "Breadboard placement"}
              </p>
              <div className="pins">
                {Object.keys(p.pins).map((pin) => (
                  <code key={pin}>{pin}</code>
                ))}
              </div>
              {p.props?.map((prop) => (
                <p key={prop.name}>
                  <strong>{prop.name}</strong> · {prop.doc}
                </p>
              ))}
              {p.notes && <p>{p.notes}</p>}
            </article>
          ))}
      </div>
    </>
  );
}

function Examples() {
  const { value, error } = useApi<Example[]>("/examples");
  return (
    <>
      <PageHeader
        title="Examples"
        subtitle="Start with an idea from the repository’s sample circuits."
      />
      <ErrorMessage message={error} />
      <div className="card-grid">
        {value?.map((example) => (
          <article className="panel card" key={example.id}>
            <CircuitBoard />
            <h2>{example.specification.title ?? example.id}</h2>
            <div className="pins">
              {example.specification.parts.map((part) => (
                <code key={part.ref}>{part.type}</code>
              ))}
            </div>
            <Link
              className="button"
              to="/"
              state={{
                prompt:
                  "Build an Arduino circuit: " +
                  (example.specification.title ?? example.id),
              }}
            >
              Use prompt
            </Link>
          </article>
        ))}
      </div>
    </>
  );
}

function Settings({
  status,
  theme,
  setTheme,
}: {
  status?: Status;
  theme: string;
  setTheme: (theme: string) => void;
}) {
  const { value, error } = useApi<Preferences>("/settings");
  const [draft, setDraft] = useState<Preferences>();
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const [manualLogin, setManualLogin] = useState(false);
  const prefs = draft ?? value;
  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFailure("");
    setMessage("");
    try {
      setDraft(await api("/settings", "PATCH", prefs));
      setMessage("Settings saved.");
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle={`CircuitAI ${status?.version ?? ""} · Local workspace`}
      />
      <ErrorMessage
        message={failure || error || status?.tinkercad.loginError}
      />
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <div className="settings-grid">
        <section className="panel card">
          <h2>
            <CircuitBoard size={19} /> Tinkercad
          </h2>
          <StatusPill status={status?.tinkercad.session ?? "unknown"} />
          <p>
            Browser {status?.tinkercad.browser ? "connected" : "idle or closed"}
            . Sign in directly in the Chrome window.
          </p>
          <button
            disabled={manualLogin || status?.tinkercad.session === "signing_in"}
            onClick={() => {
              setManualLogin(true);
              setFailure("");
              void api("/tinkercad/login", "POST")
                .catch((error) => setFailure(error.message))
                .finally(() => setManualLogin(false));
            }}
          >
            Open Chrome to sign in
          </button>
        </section>
        <section className="panel card">
          <h2>
            <Sparkles size={19} /> Gemini and generation
          </h2>
          <p>
            {status?.hasGeminiKey
              ? "Gemini API key configured."
              : "Add GEMINI_API_KEY to the local .env file and restart CircuitAI."}
          </p>
          <p className="muted">
            Simulation{" "}
            {status?.simulationEnabled
              ? "available through Tinkercad"
              : "disabled on the server"}
            .
          </p>
          {prefs && (
            <form className="settings-form" onSubmit={save}>
              <label>
                Gemini model
                <input
                  value={prefs.model}
                  maxLength={100}
                  placeholder="Automatic"
                  onChange={(e) =>
                    setDraft({ ...prefs, model: e.target.value })
                  }
                />
                <small>
                  Leave blank to select a model for your API key automatically.
                </small>
              </label>
              <label>
                Maximum generation attempts
                <input
                  type="number"
                  min={1}
                  max={6}
                  required
                  value={prefs.maxAttempts}
                  onChange={(e) =>
                    setDraft({ ...prefs, maxAttempts: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={prefs.simulate}
                  disabled={status?.simulationEnabled === false}
                  onChange={(e) =>
                    setDraft({ ...prefs, simulate: e.target.checked })
                  }
                />{" "}
                Simulate by default
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={prefs.autoRepair}
                  onChange={(e) =>
                    setDraft({ ...prefs, autoRepair: e.target.checked })
                  }
                />{" "}
                Auto-repair by default
              </label>
              <button className="primary" disabled={saving}>
                Save settings
              </button>
            </form>
          )}
        </section>
        <section className="panel card">
          <h2>Appearance</h2>
          <label>
            Theme{" "}
            <select value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
        </section>
      </div>
    </>
  );
}

function App(): ReactNode {
  const status = useApi<Status>("/status", 2500);
  const [theme, setTheme] = useState(() =>
    localStorage.getItem("circuitai-theme") === "light" ? "light" : "dark",
  );
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("circuitai-theme", theme);
  }, [theme]);
  const navigation = [
    ["/", "New Circuit", Plus],
    ["/history", "Project History", History],
    ["/components", "Component Library", Boxes],
    ["/examples", "Examples", BookOpen],
    ["/settings", "Settings", Settings2],
  ] as const;
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link className="brand" to="/">
          <span>
            <CircuitBoard size={22} />
          </span>{" "}
          CircuitAI
        </Link>
        <nav aria-label="Main navigation">
          {navigation.map(([url, name, Icon]) => (
            <NavLink key={url} to={url} end={url === "/"}>
              <Icon size={18} /> {name}
            </NavLink>
          ))}
        </nav>
        <div className="connections">
          <div>
            <Sparkles size={16} /> Gemini{" "}
            <StatusPill
              status={
                status.value?.geminiConfigured ? "configured" : "unconfigured"
              }
            />
          </div>
          <div>
            <FlaskConical size={16} /> Tinkercad{" "}
            <StatusPill status={status.value?.tinkercad.session ?? "unknown"} />
          </div>
        </div>
      </aside>
      <main>
        <div className="topbar">
          <Terminal size={16} /> Local workspace
        </div>
        <div className="content">
          <ErrorMessage message={status.error} />
          <Routes>
            <Route path="/" element={<Home status={status.value} />} />
            <Route path="/jobs/:id" element={<JobPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/components" element={<Library />} />
            <Route path="/examples" element={<Examples />} />
            <Route
              path="/settings"
              element={
                <Settings
                  status={status.value}
                  theme={theme}
                  setTheme={setTheme}
                />
              }
            />
            <Route path="*" element={<PageHeader title="Page not found" />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
