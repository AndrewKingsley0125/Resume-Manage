// A new job window's first page: its title carries the marker Resume Manager looks for to move
// the window to the virtual desktop the app is on (see openJobWindow in background.js).
document.title = (location.hash.slice(1).match(/^RM-[\w-]{6,64}$/) || ['Opening job'])[0];
