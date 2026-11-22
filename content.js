console.log("Gmail Pinner Loaded")

function getRows() {
    // console.log("in rows function")
  // return document.querySelectorAll('tr'); // returns a node list
  return document.querySelectorAll('tr.zA') //each email has class starting w zA. y0 means read, zE means unread
}

function getEmailId(row) {
  const threadEl = row.querySelector('[data-legacy-thread-id]');
  return threadEl ? threadEl.getAttribute('data-legacy-thread-id') : null;
}

function syncPinnedRows(pinnedIds) {
  const rows = Array.from(getRows());
  if (rows.length === 0) return;

  const tbody = rows[0].parentElement;

  // Pause the observer so our own DOM changes don't trigger an infinite loop!
  observer.disconnect();

  // 1. Highlight pinned rows and inject pin buttons
  rows.forEach((row) => {
    const emailID = getEmailId(row);
    if (emailID && pinnedIds.includes(emailID)) {
      row.classList.add('is-pinned');
    } else {
      row.classList.remove('is-pinned');
    }
    appendPin(row);
  });

  // 2. Reorder pinned rows in a stable order ONLY if they aren't already in position
  [...pinnedIds].reverse().forEach((id) => {
    const row = rows.find(r => getEmailId(r) === id);
    if (row) {
      tbody.prepend(row);
    }
  });
  
  // Resume watching Gmail for future changes
  observer.observe(document.body, { childList: true, subtree: true });

}

function appendPin(row) {
  // ul tag with class bqY is where the options for archive, delete, and mark as unread are
  // console.log("in append pin function");
  // const emailID = getEmailId(row);

  // If this email is already saved as pinned, keep it styled & at the top
  // if (emailID && pinnedIds.includes(emailID)) {
  //   row.classList.add('is-pinned');
  //   row.parentElement.prepend(row);
  // }

  const list = row.querySelector('ul.bqY');
  if (!list || list.querySelector('.my-pin-btn')) return;

  //make pin and append it
  const newItem = document.createElement("li");
  newItem.className = 'bqX my-pin-btn'
  newItem.textContent = '📌'
  newItem.style.cursor = 'pointer'
  newItem.title = 'Pin email'
  list.prepend(newItem);

  newItem.addEventListener('click', (e) => {
    e.stopPropagation();

    const emailID = getEmailId(row);
    if (!emailID) return;

    chrome.storage.sync.get(['pinnedEmails'], (result) => {
      const currentPinned = result.pinnedEmails || [];
      // Toggle pin on/off if clicked again!
      const updatedPinned = currentPinned.includes(emailID)
        ? currentPinned.filter(id => id !== emailID)
        : [emailID, ...currentPinned];

      chrome.storage.sync.set({ pinnedEmails: updatedPinned }, () => {
        syncPinnedRows(updatedPinned);
      });
    });
 

    const observer = new MutationObserver((mutationList) => {
    const hasChildChanges = mutationList.some(m => m.type === 'childList');
    if (!hasChildChanges) return;

    chrome.storage.sync.get(['pinnedEmails'], (result) => {
      syncPinnedRows(result.pinnedEmails || []);
    });
  });

  observer.observe(document.body, { childList: true, subtree: true });

    
  })

}

const targetNode = document.body;

const config = {
  childList: true,  // Watch for added or removed child elements
  // attributes: true, // Watch for attribute changes (e.g., class, style)
  subtree: true     // Watch all descendants, not just direct children - NO we only care ab childlist and subtree true so u know when <tr> rows added or removed
};

//Define the callback function that runs when mutations happen
const callback = (mutationList) => {
  for (const mutation of mutationList) {
    if (mutation.type === 'childList') {

      chrome.storage.sync.get(['pinnedEmails'], (result) => {
        syncPinnedRows(result.pinnedEmails || []);
      });
    } 
    
  }
};

const observer = new MutationObserver(callback);
observer.observe(targetNode, config);


// getRows();