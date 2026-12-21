/* Tank Arena - PeerJS tabanli gercek P2P ag katmani */
window.Net = (function () {
  'use strict';
  var peer = null, conn = null, h = {}, isHost = false;

  function roomToId(room) {
    var s = String(room || '').trim().toLowerCase();
    if (s.length < 3) return null;
    var hash = 5381;
    for (var i = 0; i < s.length; i++) {
      hash = ((hash * 33) ^ s.charCodeAt(i)) >>> 0;
    }
    return 'tnkarc7-' + hash.toString(36);
  }

  function destroy() {
    if (conn) { try { conn.close(); } catch (e) {} conn = null; }
    if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
  }

  function bind(c) {
    c.on('open', function () {
      if (h.onConnect) h.onConnect();
    });
    c.on('data', function (d) {
      if (h.onData) h.onData(d);
    });
    c.on('close', function () {
      if (h.onClose) h.onClose();
    });
    c.on('error', function () {
      if (h.onError) h.onError('Baglanti hatasi olustu.');
    });
  }

  function fail(msg) {
    if (h.onError) h.onError(msg);
  }

  return {
    roomToId: roomToId,
    isHost: function () { return isHost; },
    isConnected: function () { return !!(conn && conn.open); },
    host: function (room, handlers) {
      destroy(); h = handlers || {}; isHost = true;
      var id = roomToId(room);
      if (!id) { fail('Oda adi en az 3 karakter olmali.'); return; }
      if (typeof Peer === 'undefined') { fail('Baglanti kutuphanesi yuklenemedi.'); return; }
      try { peer = new Peer(id, { debug: 0 }); }
      catch (e) { fail('Baglanti baslatilamadi.'); return; }
      peer.on('open', function () { if (h.onOpen) h.onOpen(); });
      peer.on('connection', function (c) {
        if (conn && conn.open) { try { c.close(); } catch (e) {} return; }
        conn = c; bind(c);
      });
      peer.on('disconnected', function () { try { peer.reconnect(); } catch (e) {} });
      peer.on('error', function (err) {
        var t = err && err.type ? err.type : '';
        if (t === 'unavailable-id') fail('Bu oda adi su an kullanimda. Baska bir ad dene.');
        else if (t === 'network' || t === 'server-error') fail('Sunucuya ulasilamadi. Internetini kontrol et.');
        else if (t !== 'peer-unavailable') fail('Baglanti hatasi: ' + t);
      });
    },
    join: function (room, handlers) {
      destroy(); h = handlers || {}; isHost = false;
      var id = roomToId(room);
      if (!id) { fail('Oda adi en az 3 karakter olmali.'); return; }
      if (typeof Peer === 'undefined') { fail('Baglanti kutuphanesi yuklenemedi.'); return; }
      var done = false;
      try { peer = new Peer({ debug: 0 }); }
      catch (e) { fail('Baglanti baslatilamadi.'); return; }
      peer.on('open', function () {
        try {
          conn = peer.connect(id, { reliable: true, serialization: 'json' });
          bind(conn);
        } catch (e) { fail('Odaya baglanilamadi.'); }
      });
      peer.on('error', function (err) {
        var t = err && err.type ? err.type : '';
        if (t === 'peer-unavailable') fail('Bu isimde oda bulunamadi. Oda adini kontrol et.');
        else if (t === 'network' || t === 'server-error') fail('Sunucuya ulasilamadi. Internetini kontrol et.');
        else fail('Baglanti hatasi: ' + t);
      });
      setTimeout(function () {
        if (!done && !(conn && conn.open) && h.onError) h.onError('Baglanti zaman asimina ugradi. Tekrar dene.');
        done = true;
      }, 22000);
    },
    send: function (obj) {
      if (!conn || !conn.open) return false;
      try { conn.send(obj); return true; } catch (e) { return false; }
    },
    close: function () { destroy(); h = {}; }
  };
})();
