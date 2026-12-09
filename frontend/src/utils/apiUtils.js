import { API_URL } from '../config';

export const fetchPostDetails = async (postId) => {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/api/posts/${postId}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error('Failed to fetch post details');
    }

    const data = await response.json();
    
    

    return data.post;
  } catch (error) {
    console.error('[API_ERROR] Error fetching post details:', error);
    throw error;
  }
}; 