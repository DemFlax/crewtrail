import { auth, db } from './firebase-config.js';
import {
  isSignInWithEmailLink,
  signInWithEmailLink,
  getAdditionalUserInfo
} from 'firebase/auth';
import {
  doc,
  getDoc,
  updateDoc,
  serverTimestamp
} from 'firebase/firestore';

const loadingDiv = document.getElementById('loading');
const successDiv = document.getElementById('success');
const errorDiv = document.getElementById('error');

async function handleEmailLink(url) {
  const urlParams = new URLSearchParams(new URL(url).search);
  const guideId = urlParams.get('guideId');

  if (!isSignInWithEmailLink(auth, url)) {
    showError('Invalid invitation link');
    return;
  }

  if (!guideId) {
    showError('Guide ID not found in the link');
    return;
  }

  try {
    const guideDoc = await getDoc(doc(db, 'guides', guideId));

    if (!guideDoc.exists()) {
      showError('Guide not found');
      return;
    }

    const guideData = guideDoc.data();
    const email = guideData.email;

    window.localStorage.setItem('emailForSignIn', email);

    const result = await signInWithEmailLink(auth, email, url);
    const user = result.user;
    const additionalInfo = getAdditionalUserInfo(result);

    console.log('Usuario autenticado:', user.uid);
    console.log('¿Usuario nuevo?:', additionalInfo?.isNewUser);

    window.localStorage.removeItem('emailForSignIn');

    const idToken = await user.getIdToken(true);
    await fetch(`https://us-central1-${auth.app.options.projectId}.cloudfunctions.net/assignGuideClaims`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`
      },
      body: JSON.stringify({
        uid: user.uid,
        guideId: guideId
      })
    });

    await user.getIdToken(true);

    await updateDoc(doc(db, 'guides', guideId), {
      uid: user.uid,
      emailVerified: true,
      registradoEn: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    loadingDiv.classList.add('hidden');
    successDiv.classList.remove('hidden');

    setTimeout(() => {
      window.location.href = '/guide.html';
    }, 2000);

  } catch (error) {
    console.error('Error completando registro:', error);

    let errorMessage = 'Failed to complete registration';

    switch (error.code) {
      case 'auth/invalid-action-code':
        errorMessage = 'The invitation link has expired or has already been used. Please request a new one from the manager.';
        break;
      case 'auth/invalid-email':
        errorMessage = 'Invalid email.';
        break;
      case 'auth/expired-action-code':
        errorMessage = 'The link has expired. Links are valid for 6 hours.';
        break;
      default:
        errorMessage = error.message;
    }

    showError(errorMessage);
  }
}

async function init() {
  await handleEmailLink(window.location.href);
}

function showError(message) {
  loadingDiv.classList.add('hidden');
  successDiv.classList.add('hidden');
  errorDiv.textContent = message;
  errorDiv.classList.remove('hidden');
}

init();
