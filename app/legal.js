/* Zentrale Rechtstexte des Wacker-VT Jingle Player. Eine einzige Quelle fuer Programm, Handbuch-Erzeugung und Tests. */
(function (root) {
  var L = {
    // Markenhinweis, Wortlaut nach den Steinberg-Richtlinien (ASIO SDK 2.3.5)
    asioTrademark: 'ASIO is a registered trademark of Steinberg Media Technologies GmbH.',
    repoPlayer: 'https://github.com/Wacker-VT/Wacker-VT-Jingleplayer',
    repoModule: 'https://github.com/Wacker-VT/companion-module-wackervt-jingleplayer',
    gplUrl: 'https://www.gnu.org/licenses/gpl-3.0.html',
    de: {
      title: 'Lizenz und Haftung',
      license: 'Der Wacker-VT Jingle Player ist freie Software unter der GNU General Public License, Version 3 (GPLv3). Der Quellcode ist öffentlich: ',
      free: 'Die Software ist kostenlos und befindet sich in Entwicklung. Sie ist nicht für sicherheitskritische Anwendungen vorgesehen. Bitte vor jedem Einsatz ausführlich testen.',
      liability: 'Die Haftung ist auf Vorsatz und grobe Fahrlässigkeit sowie auf Schäden an Leben, Körper und Gesundheit und auf zwingende gesetzliche Fälle beschränkt.',
      content: 'Für die abgespielten Inhalte, auch urheberrechtlich (zum Beispiel GEMA-pflichtige Musik), sind die Nutzer selbst verantwortlich. Es werden keine Audioinhalte Dritter mitgeliefert.',
      third: 'Lizenzen der verwendeten Bausteine: Datei THIRD-PARTY-LICENSES.txt.'
    },
    en: {
      title: 'License and liability',
      license: 'The Wacker-VT Jingle Player is free software under the GNU General Public License, version 3 (GPLv3). The source code is public: ',
      free: 'The software is free of charge and still in development. It is not intended for safety-critical use. Please test thoroughly before every use.',
      liability: 'Liability is limited to intent and gross negligence, to injury to life, body or health, and to cases required by mandatory law.',
      content: 'Users are responsible for the content they play, including copyright (for example music subject to licensing fees). No third-party audio content is included.',
      third: 'Licenses of the components used: file THIRD-PARTY-LICENSES.txt.'
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = L; else root.WVT_LEGAL = L;
})(typeof window !== 'undefined' ? window : this);
