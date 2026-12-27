// Contact form (homepage + Contact page). Sends to /api/contact.
(function () {
  document.querySelectorAll("[data-contact-form]").forEach(function (form) {
    var msg = form.querySelector(".cf-msg");
    var btn = form.querySelector("button[type=submit]");

    function say(text, kind) {
      msg.textContent = text;
      msg.className = "cf-msg" + (kind ? " is-" + kind : "");
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = form.elements;
      var topic = form.querySelector("input[name=topic]:checked");
      var data = {
        name: f.name.value.trim(),
        reply: f.reply.value.trim(),
        message: f.message.value.trim(),
        topic: topic ? topic.value : "",
        website: f.website.value
      };
      if (!data.name) { say("Please add your name.", "error"); f.name.focus(); return; }
      if (!data.reply) { say("Please add a phone number or email so we can answer you.", "error"); f.reply.focus(); return; }
      if (!data.message) { say("Please type your message.", "error"); f.message.focus(); return; }

      btn.disabled = true;
      btn.textContent = "Sending…";
      say("");
      fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { ok: r.ok, body: b }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.body.error || "");
          form.reset();
          say("Thanks, " + data.name.split(" ")[0] + "! Your message was sent. Sam will get back to you soon.", "ok");
        })
        .catch(function (err) {
          say((err.message || "That didn't send.") + " You can also text (956) 533-8273.", "error");
        })
        .then(function () {
          btn.disabled = false;
          btn.textContent = "Send message";
        });
    });
  });
})();
