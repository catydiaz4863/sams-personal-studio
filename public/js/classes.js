// Classes page: a class that isn't on the newest schedule says "Currently
// unavailable". It switches back by itself when Sam adds the class again.
(function () {
  "use strict";
  var S = window.SPS;
  function key(name) { return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }

  S.loadSchedule().then(function (data) {
    var names = S.newestClasses(data).map(function (c) { return c.name; });
    if (!names.length) return;
    var offered = names.map(key);
    document.querySelectorAll(".class-card").forEach(function (card) {
      if (card.closest("#training")) return; // by appointment, never on the schedule
      var name = card.querySelector("h3").textContent;
      var on = S.isDropIn(name) ? names.some(S.isDropIn) : offered.indexOf(key(name)) !== -1;
      if (on !== card.classList.contains("is-off")) return; // already right
      var level = card.querySelector(".level");
      card.classList.toggle("is-off", !on);
      level.textContent = on ? card.getAttribute("data-level") : "Currently unavailable";
    });
  }).catch(function () { /* keep the printed labels */ });
})();
