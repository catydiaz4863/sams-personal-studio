// Classes page: a class that isn't on the newest schedule says "Currently
// unavailable". It switches back by itself when Sam adds the class again.
// Sam can also turn a class off on the edit page while it stays on the schedule.
(function () {
  "use strict";
  var S = window.SPS;
  var key = S.nameKey;

  S.loadSchedule().then(function (data) {
    var all = S.newestClasses(data).map(function (c) { return c.name; });
    var names = all.filter(function (n) { return !S.isOff(data, n); });
    if (!all.length) return;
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
