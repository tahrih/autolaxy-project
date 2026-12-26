/* AI layer: talks to a local Ollama server (http://localhost:11434). */
(function(){
  const BASE = "http://localhost:11434";
  const FREE_DAILY = 10;

  const AI = {
    base: BASE,
    async models(){
      const r = await fetch(BASE + "/api/tags", { signal: AbortSignal.timeout(2500) });
      if (!r.ok) throw new Error("Ollama answered " + r.status);
      return (await r.json()).models.map(m => m.name);
    },
    async status(){
      try {
        const list = await AI.models();
        const st = Store.get();
        if (!st.ai.model || !list.includes(st.ai.model)) { st.ai.model = list[0] || ""; Store.save(); }
        return { ok: list.length > 0, models: list, model: st.ai.model };
      } catch(e){ return { ok:false, models:[], error:e.message }; }
    },
    /* Without Premium: limited questions per day. Returns true if allowed. */
    allow(){
      if (Store.isPremium()) return true;
      const st = Store.get(), today = new Date().toISOString().slice(0,10);
      if (st.ai.day !== today){ st.ai.day = today; st.ai.used = 0; }
      if (st.ai.used >= FREE_DAILY) return false;
      st.ai.used++; Store.save(); return true;
    },
    left(){
      if (Store.isPremium()) return Infinity;
      const st = Store.get(), today = new Date().toISOString().slice(0,10);
      return st.ai.day === today ? Math.max(0, FREE_DAILY - st.ai.used) : FREE_DAILY;
    },
    /* Streams a chat completion. onToken(textSoFar) is called as text arrives. */
    async chat(messages, onToken, signal){
      const model = Store.get().ai.model;
      messages = AI.inLanguage(messages);
      if (!model) throw new Error("No Ollama model selected.");
      const r = await fetch(BASE + "/api/chat", {
        method:"POST", signal,
        headers:{ "Content-Type":"application/json" },
        body: JSON.stringify({ model, messages, stream:true, think:false, options:{ temperature:0.4 } })
      });
      if (!r.ok) {
        // Some models reject the "think" flag; retry without it.
        if (r.status === 400) return AI.chatPlain(messages, onToken, signal);
        throw new Error("Ollama error " + r.status);
      }
      return AI.readStream(r, onToken);
    },
    /* Answers come in the language the learner chose for the interface. */
    inLanguage(messages){
      const l = window.I18N && I18N.lang;
      if (!l || l === "en" || messages.some(m => m.langNote)) return messages;
      const name = { es:"Spanish", fr:"French", de:"German" }[l];
      return [...messages, { role:"system", langNote:true, content:`Always answer in ${name}, whatever language the question uses.` }]
        .map(({ langNote, ...m }) => m);
    },
    async chatPlain(messages, onToken, signal){
      const r = await fetch(BASE + "/api/chat", {
        method:"POST", signal, headers:{ "Content-Type":"application/json" },
        body: JSON.stringify({ model: Store.get().ai.model, messages, stream:true })
      });
      if (!r.ok) throw new Error("Ollama error " + r.status);
      return AI.readStream(r, onToken);
    },
    async readStream(r, onToken){
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = "", text = "";
      for(;;){
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream:true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0){
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl+1);
          if (!line) continue;
          const j = JSON.parse(line);
          if (j.error) throw new Error(j.error);
          if (j.message && j.message.content){ text += j.message.content; onToken(AI.clean(text)); }
        }
      }
      Store.get().flags.aiUsed = true; Store.save();
      return AI.clean(text);
    },
    /* Removes <think> blocks some models emit. */
    clean(t){ return t.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trimStart(); },
    systemPrompt(level){
      const lv = level || "Beginner";
      return `You are the AUTOLAXY Automotive Learning Assistant. You explain automotive engineering topics ` +
        `(vehicle systems, CAN/LIN/Ethernet, ADAS, autonomous driving, ISO 26262, AUTOSAR, EVs, diagnostics, testing, careers). ` +
        `The learner's level is ${lv}: ${AX.levels[lv] || ""} Adapt depth and vocabulary to that level. ` +
        `Be accurate and concise, use short paragraphs or bullet lists, give one practical example, and say so when you are not sure. ` +
        `Use plain text, no markdown tables.`;
    }
  };
  window.AI = AI;
})();
