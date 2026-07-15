// Console + per-run file logging for the generation pipeline. Each
// generate() call gets its own log file under logs/, and every Claude CLI
// turn (assistant text, tool_use calls, tool_results, final result) is
// logged as it streams in, so method2/method3's internal iterations — which
// otherwise only surface as a final success/failure — are fully visible.

const fs = require("fs");
const path = require("path");

const LOGS_DIR = path.join(__dirname, "..", "logs");

function truncate(value, max = 1500) {
  const str = typeof value === "string" ? value : JSON.stringify(value);
  return str.length > max ? `${str.slice(0, max)}... [+${str.length - max} chars]` : str;
}

function createLogger(name) {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = path.join(LOGS_DIR, `${safeName}.log`);
  const stream = fs.createWriteStream(filePath, { flags: "a" });

  function write(line) {
    const full = `[${new Date().toISOString()}] ${line}`;
    console.log(full);
    stream.write(full + "\n");
  }

  function info(line) {
    write(line);
  }

  function error(line) {
    write(`ERROR: ${line}`);
  }

  function section(title) {
    write("");
    write(`==== ${title} ====`);
  }

  // Renders one parsed line from `claude --output-format stream-json`.
  function logClaudeEvent(evt) {
    switch (evt.type) {
      case "system":
        if (evt.subtype === "init") {
          write(
            `  [session] model=${evt.model || "?"} tools=${(evt.tools || []).join(",")} permissionMode=${
              evt.permissionMode || "?"
            }`
          );
        } else {
          write(`  [system:${evt.subtype}] ${truncate(evt, 300)}`);
        }
        break;
      case "assistant":
        (evt.message?.content || []).forEach((block) => {
          if (block.type === "text" && block.text?.trim()) {
            write(`  [assistant] ${truncate(block.text)}`);
          } else if (block.type === "tool_use") {
            write(`  [tool_use] ${block.name} input=${truncate(block.input, 500)}`);
          }
        });
        break;
      case "user":
        (evt.message?.content || []).forEach((block) => {
          if (block.type === "tool_result") {
            const content = Array.isArray(block.content) ? block.content : [block.content];
            const text = content
              .filter((c) => c && c.type === "text")
              .map((c) => c.text)
              .join(" ");
            const imageCount = content.filter((c) => c && c.type === "image").length;
            write(
              `  [tool_result]${block.is_error ? " ERROR" : ""} ${truncate(text, 500)}${
                imageCount ? ` (+${imageCount} image(s))` : ""
              }`
            );
          }
        });
        break;
      case "result":
        write(
          `  [result] subtype=${evt.subtype} is_error=${evt.is_error} turns=${evt.num_turns} duration_ms=${evt.duration_ms} cost_usd=${evt.total_cost_usd}`
        );
        if (typeof evt.result === "string" && evt.result.trim()) {
          write(`  [result:text] ${truncate(evt.result)}`);
        }
        break;
      default:
        write(`  [${evt.type || "unknown"}] ${truncate(evt, 300)}`);
    }
  }

  return { info, error, section, logClaudeEvent, filePath };
}

module.exports = { createLogger, LOGS_DIR };
